import http from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { applyShotSettings, shotSettingsSchema } from '../shared/shot-settings.ts';
import { randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { briefSchema, defaultBrief, analysisSchema, directionsSchema, planSchema, stageSchemas } from '../shared/schema.ts';
import { applyRepairs, stableIssue, syncPlanSummary } from '../shared/repair.ts';
import { scopedRepairTarget } from '../shared/delivery-review.ts';
import { prepareGeneratedPrompts } from '../shared/prompt-preflight.ts';
import { replaceScriptSegment } from '../shared/script-segment.ts';
import { scriptSegmentSchema } from '../shared/schema.ts';
import { inspect, exportText, exportScripts } from '../shared/content.ts';
import { hasProductName, usableClaims } from '../shared/selling-points.ts';
import { pendingScripts, refreshScriptStale, changedDirections } from '../shared/script-freshness.ts';
import { Store, stages, identifier } from './store.mjs';
import { AppServer } from './ai.mjs';
import { readPublicPage } from './web-source.mjs';
export { resolveDesktopRuntime } from './desktop-runtime.mjs';

const mimeTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const equal = (a = '', b = '') => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
async function body(request) { const parts = []; let size = 0; for await (const chunk of request) { size += chunk.length; if (size > 12000000) throw fail('资料过大。每张图片请控制在8MB内。', 413); parts.push(chunk); } try { return JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); } catch { throw fail('请求内容不是有效JSON。'); } }
function imageType(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  throw fail('只支持PNG、JPEG或WebP图片，不接受视频、SVG或其他文件。');
}
export async function createWorkbench({ dataRoot, staticRoot, runtimeCommand, aiFactory = options => new AppServer({ ...options, command: runtimeCommand, followHost: true }), sourceReader = readPublicPage, session = randomBytes(32).toString('hex'), port = 0 } = {}) {
  const store = new Store(dataRoot); await store.init();
  const jobs = new Map(), active = new Map(), deleting = new Set();
  let stopping = false;
  const instanceId = randomUUID();
  const publicJob = job => ({ id: job.id, projectId: job.projectId, stage: job.stage, status: job.status, message: job.message, createdAt: job.createdAt, finishedAt: job.finishedAt, elapsedMs: job.finishedAt ? Date.parse(job.finishedAt) - Date.parse(job.createdAt) : ['succeeded', 'failed', 'cancelled'].includes(job.status) && job.elapsedMs !== undefined ? job.elapsedMs : Date.now() - Date.parse(job.createdAt), inputRevision: job.inputRevision, previewScripts: job.previewScripts || [], previewPrompts: job.previewPrompts || [], timings: job.timings || [], auditScope: job.auditScope, metrics: job.metrics || [], target: job.target, connectMs: job.connectMs ?? null, selection: job.selection || null, retryOptions: job.retryOptions, smartFlow: job.smartFlow });
  function interrupted(job) {
    if (['queued', 'running'].includes(job.status) && !jobs.has(job.id)) return { ...job, status: 'failed', message: '上次服务已停止，输入与成果保留。可以重试本步。' };
    return job;
  }
  async function runJob(job, sourceProject, target, instruction, options = {}) {
    const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'ecommerce-ai-'));
    let ai; const clients = new Set();
    const generate = async (client, stage, project, ...args) => { try { return await client.generate(stage, project, ...args); } finally { if (client.lastTiming) (job.metrics ||= []).push({ ...client.lastTiming, directionId: project.directions.filter(d => d.selected).length === 1 ? project.directions.find(d => d.selected).id : null }); } };
    try {
      if (job.status === 'cancelled') return;
      job.status = 'running'; job.message = '正在通过Codex处理本步内容…';
      ai = aiFactory({ cwd: scratch }); clients.add(ai); job.cancel = () => Promise.all([...clients].map(client => client.cancel())); const connectStarted = Date.now(); try { await ai.initialize(); } finally { job.connectMs = Date.now() - connectStarted; }
      job.selection = ai.selection || null;
      const images = sourceProject.assets.map(a => path.join(store.directory(sourceProject.id), 'assets', a.file));
      let result;
      const checkCurrent = async () => {
        if (job.status === 'cancelled') throw fail('任务已取消，已有内容保留。');
        if ((await store.get(job.projectId)).revision !== sourceProject.revision) throw fail('项目版本已改变。', 409);
      };
      const auditContent = async (project, directionId) => {
        const groups = project.plans.length ? project.plans.filter(plan => (!directionId || plan.directionId === directionId) && project.directions.some(d => d.id === plan.directionId && d.selected)).map(plan => [plan]) : [[]];
        const issues = [];
        for (const [index, group] of groups.entries()) {
          await checkCurrent();
          job.message = group.length ? `正在核对方向 ${index + 1}/${groups.length} 的商品依据和表达边界…` : '正在核对商品依据和表达边界…';
          const scoped = structuredClone(project);
          scoped.plans = group;
          scoped.directions = scoped.directions.filter(d => group.some(p => p.directionId === d.id));
          const audited = stageSchemas.audit.parse(await generate(ai, 'audit', scoped, images, null, '逐条审查本次提供的全部内容。当前只附一个方向的完整计划；其他方向文字仅供策略差异比较，不把未附的计划或尚未进行的步骤判为缺失。不要省略任何事实、台词、画面、引用或意图检查。'));
          await checkCurrent();
          issues.push(...audited.issues.map(issue => stableIssue(issue, scoped)));
        }
        // Each response is already validated; the per-call cap is not a matrix cap.
        return issues;
      };
      if (job.stage === 'audit' && options.repair) {
        job.message = '正在按问题修正选中方案，商品资料和未选方案保持不变…';
        const scope = options.repairIssueIndex === undefined ? null : scopedRepairTarget(sourceProject, options.repairIssueIndex);
        const scoped = structuredClone(sourceProject);
        scoped.plans = scoped.plans.filter(p => (!scope || p.directionId === scope.directionId) && scoped.directions.some(d => d.selected && d.id === p.directionId));
        scoped.directions = scoped.directions.filter(d => d.selected && (!scope || d.id === scope.directionId));
        if (scope) { scoped.audit.issues = [scope.issue]; job.message = '正在修正这一部分的相关文字，随后复查本视频；其他部分保留…'; }
        const patches = await generate(ai, 'repair', scoped, images, null, scope ? `仅处理提供的这一条问题，只允许修改方向${scope.directionId}的部分${scope.segmentId}内相关文字。必要时同步本部分口播、模块、意图，不能修改direction字段、其他部分、商品事实、时间或素材身份。若建议需要调整时间，用现有时间内能完成的最小文字修正，不扩大范围。` : instruction);
        await checkCurrent();
        const repaired = applyRepairs(sourceProject, patches, scope || undefined);
        const structural = inspect(repaired).filter(i => i.severity === 'blocker');
        if (structural.length) throw fail('修正结果未通过结构检查，原稿保留：' + structural[0].message);
        const retained = scope ? sourceProject.audit.issues.filter(i => !new RegExp(`(?:plan:|direction:)${scope.directionId}(?:[/\\.]|$)`).test(stableIssue(i, sourceProject).path)) : [];
        result = { candidate: repaired, issues: [...retained, ...await auditContent(repaired, scope?.directionId)] };
      } else if (job.stage === 'audit' && options.auditScope === 'scripts') {
        const scoped = structuredClone(sourceProject); scoped.plans = scoped.scripts.filter(p => scoped.directions.some(d => d.id === p.directionId && d.selected));
        result = stageSchemas.audit.parse(await generate(ai, 'audit', scoped, images, null, '本次只审查脚本、分镜、意图、前三秒吸引理由与购买动机。plans中是脚本，不要求六模块或参考绑定。对照商品原图核对 imageReadings，不能只信转录。缺少实际购买理由、四套同质或开头只有商品摆放没有留人理由应给出具体修改建议。'));
        result.issues = result.issues.map(issue => stableIssue(issue, scoped));
      } else if (options.rewriteDirectionId && job.stage === 'directions') {
        const scoped = structuredClone(sourceProject), original = scoped.directions.find(d => d.id === options.rewriteDirectionId);
        scoped.brief.auxiliaryCount = 0;
        result = stageSchemas.directions.parse(await generate(ai, 'directions', scoped, images, null, `${instruction || ''}\n只改方向 ${original.id}，返回一项，保留 id、selected、primary；旧方向为：${JSON.stringify(original)}`));
        if (result.directions.length !== 1 || result.directions[0].id !== original.id) throw fail('AI没有返回指定方案，旧版保留。');
        result.directions = sourceProject.directions.map(d => d.id === original.id ? { ...result.directions[0], selected: d.selected, primary: d.primary } : d);
      } else if (['scripts', 'prompts'].includes(job.stage) && !target) {
        const selected = sourceProject.directions.filter(d => d.selected && (!options.rewriteDirectionId || d.id === options.rewriteDirectionId));
        if (!selected.length || new Set(selected.map(d => d.id)).size !== selected.length) throw fail('请先确认不重复的内容方向。');
        result = { plans: [] };
        const generateDirection = async (direction, index, client) => {
          await checkCurrent();
          const started = Date.now();
          job.message = `正在生成方向 ${index + 1}/${selected.length}：${direction.title}…`;
          const scoped = structuredClone(sourceProject);
          // Keep the matrix strategy as context, but only this direction is selected.
          scoped.directions.forEach(d => { d.selected = d.id === direction.id; });
          if (sourceProject.durationOverrides?.[direction.id] !== undefined) scoped.brief.duration = sourceProject.durationOverrides[direction.id];
          scoped.plans = scoped.plans.filter(p => p.directionId === direction.id);
          scoped.scripts = scoped.scripts.filter(p => p.directionId === direction.id);
          const batchInstruction = `${instruction || ''}\n本次是完整矩阵的第${index + 1}/${selected.length}批，只返回方向${direction.id}的一份完整计划。其他未选方向仅供差异化参考，不输出它们的计划。保持本方向完整总时长和所有段落标准，不把整片时长分摊给其他方向。`;
          const batch = stageSchemas[job.stage].parse(await generate(client, job.stage, scoped, images, null, batchInstruction));
          await checkCurrent();
          if (batch.plans.length !== 1 || batch.plans[0].directionId !== direction.id) throw fail('AI返回的方向不匹配，整批结果未覆盖。请重试。');
          if (job.stage === 'prompts') {
            const script = scoped.scripts[0], prompt = batch.plans[0];
            const timing = plan => plan.segments.map(s => [s.id, s.duration, s.shots.map(x => [x.start, x.end, x.speech])]);
            if (!script || prompt.totalSeconds !== script.totalSeconds || prompt.script.trim() !== script.script.trim() || JSON.stringify(timing(prompt)) !== JSON.stringify(timing(script))) throw fail('提示词改变了已确认的脚本或时长，结果未覆盖。请重试；如需改台词，请先在脚本步骤修改。');
          }
          result.plans[index] = batch.plans[0];
          job.timings.push({ directionId: direction.id, elapsedMs: Date.now() - started });
          if (job.stage === 'scripts') job.previewScripts = result.plans.filter(Boolean);
          if (job.stage === 'prompts') job.previewPrompts = result.plans.filter(Boolean);
        };
        if ((job.stage === 'scripts' && options.parallelScripts || job.stage === 'prompts' && options.parallelPrompts) && selected.length > 1) {
          const second = aiFactory({ cwd: scratch, selection: ai.selection }); clients.add(second); const secondStarted = Date.now(); try { await second.initialize(); } finally { job.connectMs += Date.now() - secondStarted; }
          let cursor = 0, stopped = false;
          const worker = async client => { while (!stopped && cursor < selected.length) { const i = cursor++; try { await generateDirection(selected[i], i, client); } catch (error) { stopped = true; await Promise.all([...clients].map(c => c.cancel())); throw error; } } };
          const outcomes = await Promise.allSettled([worker(ai), worker(second)]);
          const failed = outcomes.find(o => o.status === 'rejected'); if (failed) throw failed.reason;
        } else for (const [index, direction] of selected.entries()) await generateDirection(direction, index, ai);
        if (options.rewriteDirectionId) { const replacement = result.plans[0]; result.plans = sourceProject.scripts.map(p => p.directionId === options.rewriteDirectionId ? replacement : p); if (!result.plans.some(p => p.directionId === replacement.directionId)) result.plans.push(replacement); }
      } else if (job.stage === 'audit') result = { issues: await auditContent(sourceProject) };
      else result = stageSchemas[job.stage].parse(await generate(ai, job.stage, sourceProject, images, target, instruction));
      if (job.status === 'cancelled') return;
      if (job.stage === 'prompts') result.plans = prepareGeneratedPrompts(result.plans, sourceProject);
      const candidate = result.candidate || structuredClone(sourceProject);
      if (job.stage === 'analysis') { candidate.analysis = result; candidate.sellingPointIds = usableClaims(candidate).map(c => c.id); }
      if (job.stage === 'directions') { candidate.directions = result.directions; if (!options.rewriteDirectionId) delete candidate.durationOverrides; }
      if (['scripts', 'prompts'].includes(job.stage)) {
        if (target && job.stage === 'scripts') {
          const plan = result.plans.find(p => p.directionId === target.directionId);
          const returned = plan?.segments.find(s => s.id === target.segmentId);
          if (!returned) throw fail('AI未返回指定段落，原稿保留。');
          replaceScriptSegment(candidate, target.directionId, returned, true);
        } else if (target) {
          const returned = result.plans.find(p => p.directionId === target.directionId)?.segments.find(s => s.id === target.segmentId);
          const original = candidate.plans.find(p => p.directionId === target.directionId), pos = original?.segments.findIndex(s => s.id === target.segmentId);
          if (!returned || !original || pos < 0 || returned.duration !== original.segments[pos].duration) throw fail('局部重写改变了目标段或时长，结果未覆盖。请重试。');
          const timing = s => s.shots.map(x => [x.start, x.end, x.speech]);
          if (JSON.stringify(timing(returned)) !== JSON.stringify(timing(original.segments[pos]))) throw fail('局部重写改变了已确认的台词或分镜时间，结果未覆盖。要改台词或节奏，请先回到脚本步骤。');
          original.segments[pos] = returned;
          original.script = original.segments.flatMap(s => s.shots.map(x => x.speech).filter(Boolean)).join('\n');
        } else if (job.stage === 'scripts') candidate.scripts = result.plans;
        else candidate.plans = result.plans;
      }
      if (job.stage === 'scripts' && (target || options.rewriteDirectionId)) {
        const changedId = target?.directionId || options.rewriteDirectionId;
        syncPlanSummary(candidate, changedId);
      }
      const deterministic = inspect(candidate, options.auditScope === 'scripts' ? 'scripts' : job.stage);
      let semantic = job.stage === 'audit' ? result.issues : [];
      if (job.status === 'cancelled') return;
      const allIssues = [...deterministic, ...semantic];
      const updated = await store.update(job.projectId, sourceProject.revision, p => {
        if (job.status === 'cancelled') throw fail('任务已取消，输入保留。', 409);
        job.committing = true;
        const previousScriptAudit = p.scriptAudit;
        p.scriptAudit = job.stage === 'audit' && !options.repair && previousScriptAudit?.revision === p.revision
          ? { revision: p.revision + 1, issues: [...previousScriptAudit.issues, ...allIssues.filter(i => i.severity === 'blocker')] }
          : null;
        if (options.auditScope === 'scripts') {
          p.scriptAudit = { revision: p.revision + 1, issues: allIssues };
          // A read-only script check cannot invalidate a final check of identical content.
          // Newly discovered blockers still prevent using the previously accepted export.
          if (p.audit?.revision === p.revision && !p.stale.length) {
            p.audit = { revision: p.revision + 1, issues: [...p.audit.issues, ...allIssues.filter(i => i.severity === 'blocker')] };
          }
          return;
        }
        Object.assign(p, { durationOverrides: candidate.durationOverrides, analysis: candidate.analysis, directions: candidate.directions, scripts: candidate.scripts, plans: candidate.plans });
        if (job.stage === 'analysis') p.sellingPointIds = candidate.sellingPointIds;
        const position = stages.indexOf(job.stage);
        p.stale = [...new Set([...p.stale.filter(s => s !== job.stage), ...stages.slice(position + 1)])];
        if (job.stage === 'analysis') delete p.pendingScriptDirectionIds;
        if (job.stage === 'directions') {
          p.pendingScriptDirectionIds = options.rewriteDirectionId ? [...new Set([...pendingScripts(sourceProject), ...changedDirections(sourceProject.directions, p.directions)])] : p.directions.map(d => d.id);
          refreshScriptStale(p);
        }
        if (job.stage === 'scripts' && !target) {
          const generated = options.rewriteDirectionId ? [options.rewriteDirectionId] : sourceProject.directions.filter(d => d.selected).map(d => d.id);
          p.pendingScriptDirectionIds = pendingScripts(sourceProject).filter(id => !generated.includes(id));
          refreshScriptStale(p);
        }
        p.audit = { revision: p.revision + 1, issues: allIssues };
      });
      job.status = 'succeeded'; job.message = target && job.stage === 'scripts' ? '本段已更新，完整口播已同步；其他段落和方案未改动。请核对内容，之后再细化提示词。' : allIssues.some(i => i.severity === 'blocker') ? '已保存为待核实草稿，请查看问题与依据。' : '本步内容已保存。';
      job.resultRevision = updated.revision;
    } catch (error) { if (job.status !== 'cancelled') { job.status = 'failed'; job.message = error.status === 409 ? '生成期间项目已修改；旧结果未覆盖新内容，请重试。' : error.message; } }
    finally {
      for (const client of clients) client.close(); job.finishedAt = new Date().toISOString(); job.previewScripts = []; job.previewPrompts = []; active.delete(job.projectId); delete job.cancel;
      try { await store.get(job.projectId); await store.atomic(path.join(store.directory(job.projectId), `job-${job.id}.json`), publicJob(job)); } catch {}
      await fs.rm(scratch, { recursive: true, force: true });
    }
  }
  const server = http.createServer(async (request, response) => {
    const origin = `http://127.0.0.1:${server.address()?.port}`;
    const headers = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" };
    const json = (value, status = 200) => { response.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify(value)); };
    try {
      if (request.headers.host !== `127.0.0.1:${server.address()?.port}`) throw fail('拒绝非本机工作台来源。', 403);
      if (request.headers.origin && request.headers.origin !== origin) throw fail('拒绝跨站请求。', 403);
      if (request.headers['sec-fetch-site'] === 'cross-site') throw fail('请直接从Codex打开本机工作台。', 403);
      const url = new URL(request.url, origin), route = url.pathname.split('/').filter(Boolean), method = request.method;
      if (url.pathname === '/health' && method === 'GET') { json({ name: 'ecommerce-prompts', version: '0.5.9', status: stopping ? 'stopping' : 'healthy', pid: process.pid, instanceId }); return; }
      if (route[0] !== 'api') {
        if (method !== 'GET') throw fail('不支持此操作。', 405);
        let relative; try { relative = decodeURIComponent(url.pathname).replace(/^\//, '') || 'index.html'; } catch { throw fail('路径编码无效。'); }
        const filename = path.resolve(staticRoot, relative);
        if (!filename.startsWith(path.resolve(staticRoot) + path.sep)) throw fail('无法访问此路径。', 403);
        const ext = path.extname(filename); if (!mimeTypes[ext]) throw fail('页面不存在。', 404);
        const bytes = await fs.readFile(filename).catch(() => { throw fail('页面不存在。', 404); });
        response.writeHead(200, { ...headers, 'Content-Type': mimeTypes[ext], ...(relative === 'index.html' ? { 'Set-Cookie': `workbench=${session}; HttpOnly; SameSite=Strict; Path=/` } : {}) }); response.end(bytes); return;
      }
      const cookie = request.headers.cookie?.split(';').map(x => x.trim()).find(x => x.startsWith('workbench='))?.slice(10);
      if (!equal(cookie, session)) throw fail('工作台会话已过期，请重新打开页面。', 401);
      if (method !== 'GET' && request.headers.origin !== origin) throw fail('拒绝缺少同源信息的修改请求。', 403);
      if (method !== 'GET' && !request.headers['content-type']?.startsWith('application/json')) throw fail('只接受JSON请求。', 415);
      if (url.pathname === '/api/runtime' && method === 'GET') {
        const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'ecommerce-connection-')); let client;
        try { client = aiFactory({ cwd: scratch, timeout: 15000 }); await client.initialize(); json({ selection: client.selection || null, message: client.selection ? '' : '当前连接未提供任务模型信息。' }); }
        catch (e) { json({ selection: null, message: e.message }); }
        finally { client?.close(); await fs.rm(scratch, { recursive: true, force: true }); }
        return;
      }
      if (url.pathname === '/api/projects') {
        if (method === 'GET') { json(await store.list()); return; }
        if (method === 'POST') { json(await store.create(briefSchema.parse((await body(request)).brief || defaultBrief)), 201); return; }
      }
      if (route[1] !== 'projects' || !route[2]) throw fail('接口不存在。', 404);
      const id = identifier(route[2]), p = await store.get(id);
      if (route[3] === 'product' && method === 'DELETE') {
        const input = z.object({ confirmName: z.string(), members: z.array(z.object({ id: z.string(), revision: z.number().int() })).min(1).max(100) }).parse(await body(request));
        if (input.confirmName !== p.brief.name) throw fail('请确认商品名称。');
        const ids = input.members.map(m => m.id);
        if (ids.some(id => deleting.has(id) || active.has(id))) throw fail('先取消运行中的任务，再删除商品。', 409);
        ids.forEach(id => deleting.add(id));
        try { json(await store.recycle(input.members, p.productId, () => !ids.some(id => active.has(id)))); }
        finally { ids.forEach(id => deleting.delete(id)); }
        return;
      }
      if (route.length === 3) {
        if (method === 'GET') { json(p); return; }
        if (method === 'PATCH') {
          const input = await body(request), section = input.section;
          const schemas = { brief: briefSchema, analysis: analysisSchema, directions: directionsSchema, scripts: stageSchemas.scripts.shape.plans, prompts: z.array(planSchema).max(6), creationName: z.string().trim().min(1).max(120), sellingPointIds: z.array(z.string()).max(40) };
          if (!schemas[section]) throw fail('不支持修改这个字段。');
          const value = schemas[section].parse(input.value);
          json(await store.update(id, input.expectedRevision, next => {
            const existing = schemas[section].safeParse(next[section === 'prompts' ? 'plans' : section]);
            if (existing.success && isDeepStrictEqual(existing.data, value)) return;
            if (section === 'creationName') { next.creationName = value; if (next.audit) next.audit.revision = next.revision + 1; if (next.scriptAudit) next.scriptAudit.revision = next.revision + 1; }
            else if (section === 'sellingPointIds') {
              const allowed = new Set(usableClaims(next).map(c => c.id));
              if (new Set(value).size !== value.length || value.some(id => !allowed.has(id))) throw fail('只能选用已有资料支持的卖点；不确定的信息请先补充资料。');
              next.sellingPointIds = value; store.invalidate(next, 'directions');
            }
            else if (section === 'brief') {
              const factsChanged = ['name', 'variant', 'introduction'].some(key => next.brief[key] !== value[key]);
              const styleChanged = ['character', 'tone', 'duration', 'allowLong', 'auxiliaryCount', 'creativeStyle'].some(key => next.brief[key] !== value[key]);
              if (next.brief.duration !== value.duration) delete next.durationOverrides;
              next.brief = value;
              if (factsChanged) { store.syncIntro(next); store.invalidate(next, 'analysis'); }
              else if (styleChanged) store.invalidate(next, 'directions');
              else { if (next.audit) next.audit.revision = next.revision + 1; if (next.scriptAudit) next.scriptAudit.revision = next.revision + 1; }
            }
            else if (section === 'analysis') { next.analysis = value; store.invalidate(next, 'directions'); }
            else if (section === 'directions') {
              const content = ds => ds.map(({ selected, primary, ...d }) => d);
              const selectionOnly = isDeepStrictEqual(content(next.directions), content(value));
              const pending = [...new Set([...pendingScripts(next), ...changedDirections(next.directions, value)])];
              next.directions = value; store.invalidate(next, selectionOnly ? 'audit' : 'scripts');
              next.pendingScriptDirectionIds = pending; refreshScriptStale(next);
            }
            else {
              const previous = next[section === 'scripts' ? 'scripts' : 'plans']; next[section === 'scripts' ? 'scripts' : 'plans'] = value;
              for (const plan of value) if (JSON.stringify(previous.find(p => p.directionId === plan.directionId)) !== JSON.stringify(plan)) {
                if (section === 'scripts' && next.durationOverrides?.[plan.directionId] !== undefined) next.durationOverrides[plan.directionId] = plan.totalSeconds;
                syncPlanSummary(next, plan.directionId, plan);
              }
              store.invalidate(next, section === 'scripts' ? 'prompts' : 'audit');
            }
          })); return;
        }
        if (method === 'DELETE') {
          const input = await body(request); if (input.confirmName !== p.brief.name) throw fail('请确认要删除的项目名称。');
          if (active.has(id) || deleting.has(id)) throw fail('请先取消正在进行的任务，再删除项目。', 409);
          deleting.add(id);
          try { json(await store.recycle([{ id, revision: input.expectedRevision ?? p.revision }], null, () => !active.has(id))); }
          finally { deleting.delete(id); }
          return;
        }
      }
      if (route[3] === 'prompt-shot-settings' && method === 'PATCH') {
        if (active.has(id) || deleting.has(id)) throw fail('请先等当前任务完成，或取消后再保存。', 409);
        const input = shotSettingsSchema.parse(await body(request));
        json(await store.update(id, input.expectedRevision, next => { Object.assign(next, applyShotSettings(next, input)); })); return;
      }
      if (route[3] === 'script-segment' && method === 'PATCH') {
        if (active.has(id) || deleting.has(id)) throw fail('请先等当前任务完成，或取消后再保存。', 409);
        const input = z.object({ expectedRevision: z.number().int(), directionId: z.string(), segment: scriptSegmentSchema }).parse(await body(request));
        json(await store.update(id, input.expectedRevision, next => {
          const plan = next.scripts.find(s => s.directionId === input.directionId);
          const matches = plan?.segments.filter(s => s.id === input.segment.id) || [];
          const existing = scriptSegmentSchema.safeParse(matches[0]);
          if (plan && matches.length === 1 && existing.success && isDeepStrictEqual(existing.data, input.segment)
            && plan.script === plan.segments.flatMap(s => s.shots.map(x => x.speech).filter(Boolean)).join('\n')
            && plan.totalSeconds === plan.segments.reduce((sum, s) => sum + s.duration, 0)) return;
          try { replaceScriptSegment(next, input.directionId, input.segment); syncPlanSummary(next, input.directionId); } catch (e) { throw fail(e.message); }
          store.invalidate(next, 'prompts');
        })); return;
      }
      if (route[3] === 'creations' && method === 'POST') {
        if (active.has(id) || deleting.has(id)) throw fail('请等当前创作完成，或先取消任务。', 409);
        const input = z.object({ expectedRevision: z.number().int(), name: z.string().trim().min(1).max(120) }).parse(await body(request));
        json(await store.createCreation(id, input.expectedRevision, input.name), 201); return;
      }
      if (route[3] === 'history') {
        if (method === 'GET') { json(await store.history(id)); return; }
        if (method === 'POST') { const input = await body(request); json(await store.restore(id, input.expectedRevision, input.revision)); return; }
      }
      if (route[3] === 'assets') {
        if (method === 'POST' && !route[4]) {
          const input = z.object({ expectedRevision: z.number().int(), label: z.string().min(1).max(120), description: z.string().max(2000).optional(), role: z.enum(['product', 'person', 'scene', 'other']), base64: z.string().max(11200000), binding: z.object({ directionId: z.string(), segmentId: z.string(), key: z.string() }).optional() }).parse(await body(request));
          if (p.assets.length >= 9) throw fail('当前版本每个项目最多9张参考图，请保留关键素材。');
          if (!/^[A-Za-z0-9+/]*={0,2}$/.test(input.base64)) throw fail('图片编码无效。');
          const bytes = Buffer.from(input.base64, 'base64'); if (bytes.length < 12 || bytes.length > 8000000) throw fail('图片应小于8MB且格式完整。');
          const mime = imageType(bytes), assetId = randomUUID();
          const result = await store.update(id, input.expectedRevision, async next => {
            const ref = input.binding && next.plans.find(p => p.directionId === input.binding.directionId)?.segments.find(s => s.id === input.binding.segmentId)?.refs.find(r => r.key === input.binding.key);
            if (input.binding && (!ref || ref.role !== input.role)) throw fail('参考位置或图片用途不匹配，请重新选择。');
            if (next.assets.length >= 9) throw fail('最多保留9张参考图。');
            await fs.writeFile(path.join(store.directory(id), 'assets', assetId), bytes, { mode: 0o600 });
            next.assets.push({ id: assetId, file: assetId, mime, label: input.label, description: input.description || '', role: input.role });
            if (ref) { ref.assetId = assetId; store.invalidate(next, 'audit'); }
            else store.invalidate(next, input.role === 'product' ? 'analysis' : 'prompts');
          }); json(result); return;
        }
        const asset = p.assets.find(a => a.id === identifier(route[4] || 'missing'));
        if (!asset) throw fail('素材不存在。', 404);
        if (method === 'PATCH') {
          const input = z.object({ expectedRevision: z.number().int(), label: z.string().min(1).max(120), description: z.string().max(2000), role: z.enum(['product', 'person', 'scene', 'other']).optional() }).parse(await body(request));
          json(await store.update(id, input.expectedRevision, next => { const a = next.assets.find(a => a.id === asset.id); const oldRole = a.role;
            if (input.label === a.label && input.description === (a.description || '') && (input.role || a.role) === a.role) return;
            a.label = input.label; a.description = input.description; a.role = input.role || a.role;
            if (oldRole !== a.role) {
              for (const plan of next.plans) for (const s of plan.segments) for (const ref of s.refs) if (ref.assetId === a.id && ref.role !== a.role) ref.assetId = null;
              // Product role changes invalidate image-derived facts; never upgrade a
              // scene/person image's visible text into supported facts implicitly.
              store.invalidate(next, oldRole === 'product' || a.role === 'product' ? 'analysis' : 'audit');
            } else store.invalidate(next, 'audit');
          })); return;
        }
        if (method === 'GET') { response.writeHead(200, { ...headers, 'Content-Type': asset.mime }); response.end(await fs.readFile(path.join(store.directory(id), 'assets', asset.file))); return; }
        if (method === 'DELETE') {
          const input = await body(request); json(await store.update(id, input.expectedRevision, async next => { next.assets = next.assets.filter(a => a.id !== asset.id); await fs.unlink(path.join(store.directory(id), 'assets', asset.file)); store.invalidate(next, asset.role === 'product' ? 'analysis' : 'prompts'); })); return;
        }
      }
      if (route[3] === 'sources' && method === 'POST') {
        const input = z.object({ expectedRevision: z.number().int(), url: z.string().max(2000), text: z.string().max(40000).optional(), label: z.string().max(120).optional() }).parse(await body(request));
        let source = { id: randomUUID(), type: input.text ? 'pasted' : 'web', label: input.label || '商品网页资料', url: input.url, text: input.text || '', readAt: new Date().toISOString(), status: 'available', error: '' };
        if (!input.text) try { Object.assign(source, await sourceReader(input.url)); } catch (e) { Object.assign(source, { status: 'unavailable', error: e.message, text: '' }); }
        json(await store.update(id, input.expectedRevision, next => { if (next.sources.length >= 12) throw fail('最多保留12份来源，请精简为当前商品的必要资料。'); next.sources.push(source); store.invalidate(next, 'analysis'); })); return;
      }
      if (route[3] === 'jobs') {
        if (method === 'GET' && route[4] === 'latest') {
          const stored = await Promise.all((await fs.readdir(store.directory(id))).filter(name => /^job-[a-f0-9-]+\.json$/.test(name)).map(async name => { try { const j = JSON.parse(await fs.readFile(path.join(store.directory(id), name), 'utf8')); return j.projectId === id ? jobs.get(j.id) || interrupted(j) : null; } catch { return null; } }));
          const latest = stored.filter(Boolean).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
          json(latest ? publicJob(latest) : null); return;
        }
        if (method === 'POST' && !route[4]) {
          const input = z.object({ stage: z.enum(stages), inputRevision: z.number().int(), requestId: z.string().uuid(), target: z.object({ directionId: z.string(), segmentId: z.string() }).optional(), instruction: z.string().max(3000).optional(), parallelScripts: z.boolean().optional(), parallelPrompts: z.boolean().optional(), rewriteDirectionId: z.string().optional(), auditScope: z.literal('scripts').optional(), repair: z.boolean().optional(), repairIssueIndex: z.number().int().nonnegative().optional(), smartFlow: z.boolean().optional() }).parse(await body(request));
          const prior = [...jobs.values()].find(j => j.projectId === id && j.requestId === input.requestId); if (prior) { json(publicJob(prior)); return; }
          if (active.has(id) || deleting.has(id)) throw fail('这个项目已有任务或正在删除，可以先取消。', 409);
          if (p.revision !== input.inputRevision) throw fail('资料版本已改变，请刷新后重试。', 409);
          if (!p.brief.consent) throw fail('请先确认将商品文字和选定图片交给Codex AI处理。');
          if (!p.sources.some(s => s.status === 'available' && s.text.trim()) && !p.assets.some(a => a.role === 'product') && !hasProductName(p)) throw fail('先告诉我卖的是什么商品，一句话或一张商品图就可以开始。');
          if (input.repair && (input.stage !== 'audit' || input.auditScope || input.target || input.rewriteDirectionId || p.stale.length || !p.audit || p.audit.revision !== p.revision || !p.audit.issues.length)) throw fail('请先检查当前提示词，再按问题修正；商品资料不会自动改变。');
          if (input.repairIssueIndex !== undefined) { if (!input.repair) throw fail('局部修正需要有效检查结果。'); try { scopedRepairTarget(p, input.repairIssueIndex); } catch (e) { throw fail(e.message); } }
          if (input.auditScope && input.stage !== 'audit') throw fail('脚本检查只能用于检查任务。');
          if (input.rewriteDirectionId && (!['directions', 'scripts'].includes(input.stage) || !p.directions.some(d => d.id === input.rewriteDirectionId && d.selected))) throw fail('请先完成并选用这个方案，再单独修改。');
          const needs = input.auditScope === 'scripts' ? 'scripts' : { directions: 'analysis', scripts: 'directions', prompts: 'scripts', audit: 'prompts' }[input.stage];
          const artifacts = { analysis: !!p.analysis, directions: !!p.directions.length, scripts: !!p.scripts.length, prompts: !!p.plans.length };
          if (needs && (!artifacts[needs] || stages.slice(0, stages.indexOf(needs) + 1).some(s => p.stale.includes(s)))) throw fail('上一步内容仍待更新，请先完成上一步。');
          if (needs) {
            const issues = inspect(p, needs).filter(i => i.severity === 'blocker');
            if (issues.length) throw Object.assign(fail(issues[0].message + ' ' + issues[0].suggestion), { stage: needs, issues });
          }
          if (input.target) {
            if (!['scripts', 'prompts'].includes(input.stage) || input.rewriteDirectionId) throw fail('局部调整只能指定一个脚本或提示词段落。');
            const list = input.stage === 'scripts' ? p.scripts : p.plans;
            if (!list.find(x => x.directionId === input.target.directionId)?.segments.some(s => s.id === input.target.segmentId)) throw fail('指定段落不存在，请重新选择。');
            if (input.stage === 'scripts' && (p.stale.includes('scripts') || !input.instruction?.trim())) throw fail('请先完成当前脚本，并填写本段调整要求。');
          }
          const { stage, inputRevision, requestId, smartFlow, ...retryOptions } = input;
          const job = { id: randomUUID(), projectId: id, requestId, stage, status: 'queued', message: '准备处理…', createdAt: new Date().toISOString(), inputRevision: p.revision, timings: [], target: input.target, auditScope: input.auditScope, retryOptions, smartFlow: smartFlow || false };
          jobs.set(job.id, job); active.set(id, job); await store.atomic(path.join(store.directory(id), `job-${job.id}.json`), publicJob(job));
          json(publicJob(job), 202); void runJob(job, p, input.target, input.instruction, input); return;
        }
        const jobId = identifier(route[4] || 'missing');
        let job = jobs.get(jobId);
        if (!job) { try { job = interrupted(JSON.parse(await fs.readFile(path.join(store.directory(id), `job-${jobId}.json`), 'utf8'))); } catch { throw fail('任务不存在。', 404); } }
        if (job.projectId !== id) throw fail('任务不属于本项目。', 404);
        if (method === 'GET') { json(publicJob(job)); return; }
        if (method === 'POST' && route[5] === 'cancel') { if (job.committing && ['queued', 'running'].includes(job.status)) throw fail('结果正在保存，已经进入不可取消的最后一步，请稍候。', 409); if (['queued', 'running'].includes(job.status)) { job.status = 'cancelled'; job.message = '任务已取消，已有内容保留。'; await job.cancel?.(); } json(publicJob(job)); return; }
      }
      if (route[3] === 'exports' && method === 'POST') {
        const input = z.object({ format: z.enum(['md', 'txt']), includeNotes: z.boolean(), generic: z.boolean(), expectedRevision: z.number().int(), directionIds: z.array(z.string()).optional(), kind: z.literal('scripts').optional(), promptLayout: z.enum(['segments', 'whole']).optional(), saveLocal: z.boolean().optional() }).parse(await body(request));
        if (input.expectedRevision !== p.revision) throw fail('项目已改变，请先加载最新内容。', 409);
        let text; try { text = input.kind === 'scripts' ? exportScripts(p, input.directionIds) : exportText(p, { notes: input.includeNotes, generic: input.generic, directionIds: input.directionIds, layout: input.promptLayout }); } catch (e) { throw fail(e.message, 409); }
        let localPath;
        if (input.saveLocal) await store.locked(id, async () => {
          const current = await store.get(id);
          if (current.revision !== input.expectedRevision) throw fail('项目已改变，请重新导出。', 409);
          const directory = path.join(store.directory(id), 'exports');
          await fs.mkdir(directory, { recursive: true, mode: 0o700 });
          localPath = path.join(directory, `prompt-v${p.revision}-${randomUUID()}.${input.format}`);
          await fs.writeFile(localPath, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        });
        json({ localPath, filename: `${p.brief.name.replace(/[\\/:*?"<>|\r\n]/g, '-').slice(0, 80)}-提示词.${input.format}`, text }); return;
      }
      throw fail('接口不存在。', 404);
    } catch (error) {
      if (response.headersSent) { response.end(); return; }
      const invalid = error instanceof z.ZodError;
      json({ stage: error.stage || null, issues: error.issues || [], code: invalid ? 'INVALID_INPUT' : String(error.status || 500), message: invalid ? '部分字段格式不符合要求，请检查输入。' : error.status ? error.message : '操作未完成，请重试；原有内容已保留。', fieldErrors: invalid ? error.issues.map(i => ({ path: i.path.join('.'), message: i.message })) : [], retryable: !error.status || error.status >= 500, recoveryAction: '检查输入或重新加载最新项目后重试。' }, invalid ? 400 : error.status || 500);
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const close = async () => { stopping = true; for (const job of active.values()) { if (job.committing) { await store.locked(job.projectId, async () => {}); continue; } job.status = 'cancelled'; await job.cancel?.(); } server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); };
  return { server, store, jobs, session, instanceId, url: `http://127.0.0.1:${server.address().port}`, close };
}
