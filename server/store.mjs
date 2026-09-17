import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { copyBlockers } from '../shared/content.ts';
import { defaultBrief, scriptPlanSchema } from '../shared/schema.ts';

export const stages = ['analysis', 'directions', 'scripts', 'prompts', 'audit'];
export function identifier(value) { if (!/^[a-zA-Z0-9_-]{1,80}$/.test(value)) throw Object.assign(new Error('无效的项目或素材编号'), { status: 400 }); return value; }
export class Store {
  constructor(root) { this.root = path.resolve(root); this.locks = new Map(); }
  async init() { await fs.mkdir(this.root, { recursive: true, mode: 0o700 }); }
  directory(id) { return path.join(this.root, identifier(id)); }
  async atomic(file, value) { const temporary = `${file}.${randomUUID()}.tmp`; await fs.writeFile(temporary, JSON.stringify(value), { mode: 0o600 }); await fs.rename(temporary, file); }
  async locked(id, fn) {
    const previous = this.locks.get(id) || Promise.resolve();
    const running = previous.catch(() => {}).then(fn); this.locks.set(id, running);
    try { return await running; } finally { if (this.locks.get(id) === running) this.locks.delete(id); }
  }
  async create(brief = defaultBrief) {
    const id = randomUUID(), project = { id, productId: id, creationName: '创作 1', revision: 1, updatedAt: new Date().toISOString(), brief, sources: [], assets: [], analysis: null, directions: [], scripts: [], plans: [], stale: [...stages], audit: null };
    const dir = this.directory(id); await fs.mkdir(path.join(dir, 'assets'), { recursive: true, mode: 0o700 }); await fs.mkdir(path.join(dir, 'history'), { mode: 0o700 });
    this.syncIntro(project); await this.atomic(path.join(dir, 'project.json'), project); return project;
  }
  syncIntro(project) { project.sources = project.sources.filter(s => s.id !== 'intro'); if (project.brief.introduction.trim()) project.sources.unshift({ id: 'intro', type: 'intro', label: '用户商品介绍', url: '', text: project.brief.introduction, readAt: '', status: 'available', error: '' }); }
  normalize(p) { return { ...p, productId: p.productId || p.id, creationName: p.creationName || '创作 1', scripts: p.scripts ?? p.plans.map(plan => scriptPlanSchema.parse(plan)) }; }
  async get(id) { try { return this.normalize(JSON.parse(await fs.readFile(path.join(this.directory(id), 'project.json'), 'utf8'))); } catch (e) { if (e.code === 'ENOENT') throw Object.assign(new Error('这个项目不存在或已删除。'), { status: 404 }); throw e; } }
  async list() { const names = await fs.readdir(this.root, { withFileTypes: true }); const result = []; for (const n of names) if (n.isDirectory() && /^[a-zA-Z0-9_-]+$/.test(n.name)) { try { const p = await this.get(n.name); result.push({ id: p.id, productId: p.productId, creationName: p.creationName, name: p.brief.name, revision: p.revision, updatedAt: p.updatedAt, stale: p.stale, deliveryStatus: copyBlockers(p).length ? (p.audit?.revision === p.revision && !p.stale.length ? 'needs-fixes' : 'draft') : 'ready' }); } catch {} } return result.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)); }
  async createCreation(id, expected, name) {
    return this.locked(id, async () => {
      const source = await this.get(id);
      if (source.revision !== expected) throw Object.assign(new Error('资料已改变，请重新加载后新建创作。'), { status: 409 });
      const nextId = randomUUID(), temp = await fs.mkdtemp(path.join(this.root, '.creation-'));
      try {
        await fs.mkdir(path.join(temp, 'assets'), { mode: 0o700 });
        await fs.mkdir(path.join(temp, 'history'), { mode: 0o700 });
        for (const a of source.assets) await fs.copyFile(path.join(this.directory(id), 'assets', identifier(a.file)), path.join(temp, 'assets', a.file));
        const validAnalysis = source.analysis && !source.stale.includes('analysis');
        const next = { ...structuredClone(source), id: nextId, creationName: name, revision: 1, updatedAt: new Date().toISOString(), analysis: validAnalysis ? source.analysis : null, directions: [], scripts: [], plans: [], audit: null, scriptAudit: null, stale: stages.slice(validAnalysis ? 1 : 0) };
        delete next.durationOverrides;
        await this.atomic(path.join(temp, 'project.json'), next);
        await fs.rename(temp, this.directory(nextId));
        return next;
      } catch (error) { await fs.rm(temp, { recursive: true, force: true }); throw error; }
    });
  }
  async update(id, expected, mutate) {
    return this.locked(id, async () => {
      const p = await this.get(id); if (p.revision !== expected) throw Object.assign(new Error('项目已被修改。请重新加载最新版本，避免覆盖新内容。'), { status: 409 });
      const next = structuredClone(p); await mutate(next);
      if (isDeepStrictEqual(next, p)) return p;
      next.revision++; next.updatedAt = new Date().toISOString();
      const dir = this.directory(id); await this.atomic(path.join(dir, 'history', `${p.revision}.json`), p); await this.atomic(path.join(dir, 'project.json'), next); return next;
    });
  }
  invalidate(p, from) { const affected = stages.slice(stages.indexOf(from)); p.stale = [...new Set([...p.stale, ...affected])]; p.audit = null; p.scriptAudit = null; if (['analysis', 'directions', 'scripts'].includes(from)) delete p.pendingScriptDirectionIds; }
  async history(id) { await this.get(id); return (await fs.readdir(path.join(this.directory(id), 'history'))).filter(n => /^\d+\.json$/.test(n)).map(n => Number(n.slice(0, -5))).sort((a, b) => b - a).slice(0, 30); }
  async restore(id, expected, revision) {
    if (!Number.isInteger(revision) || revision < 1) throw new Error('无效历史版本');
    const old = this.normalize(JSON.parse(await fs.readFile(path.join(this.directory(id), 'history', `${revision}.json`), 'utf8')));
    return this.update(id, expected, p => {
      const validIds = new Set(p.assets.map(a => a.id)), currentRevision = p.revision;
      const missingFrom = !old.analysis ? 0 : !old.directions.length ? 1 : !old.plans.length ? 2 : 3;
      const stale = [...new Set([...(old.stale || []), ...stages.slice(missingFrom)])];
      Object.assign(p, old, { revision: currentRevision, assets: old.assets.filter(a => validIds.has(a.id)), audit: null, scriptAudit: null, pendingScriptDirectionIds: old.pendingScriptDirectionIds, durationOverrides: old.durationOverrides, stale });
    });
  }
  async recycle(members, productId, canDelete = () => true) {
    const ordered = [...members].sort((a, b) => a.id.localeCompare(b.id));
    if (!ordered.length || new Set(ordered.map(x => x.id)).size !== ordered.length) throw Object.assign(new Error('删除范围无效。'), { status: 400 });
    const work = async () => {
      if (!canDelete()) throw Object.assign(new Error('请先取消正在进行的任务。'), { status: 409 });
      const current = await Promise.all(ordered.map(x => this.get(x.id)));
      if (current.some((p, i) => p.revision !== ordered[i].revision || productId && p.productId !== productId)) throw Object.assign(new Error('项目已更新，请重新确认删除范围。'), { status: 409 });
      if (productId && (await this.list()).filter(p => p.productId === productId).map(p => p.id).sort().join() !== ordered.map(p => p.id).join()) throw Object.assign(new Error('创作列表已改变，请重新确认。'), { status: 409 });
      const trash = path.join(this.root, '.trash'); await fs.mkdir(trash, { recursive: true, mode: 0o700 });
      const destination = await fs.mkdtemp(path.join(trash, 'deleted-')), moved = [];
      try { for (const p of current) { await fs.rename(this.directory(p.id), path.join(destination, p.id)); moved.push(p.id); } }
      catch (error) { for (const id of moved.reverse()) await fs.rename(path.join(destination, id), this.directory(id)); throw error; }
      return { deleted: current.map(p => p.id), recoveryPath: destination };
    };
    const lock = i => i === ordered.length ? work() : this.locked(ordered[i].id, () => lock(i + 1));
    return lock(0);
  }
  async remove(id) { const p = await this.get(id); return this.recycle([{ id, revision: p.revision }]); }
}
