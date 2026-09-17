import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DraftFeedback } from './draft-feedback.tsx';
import { JobTiming, type Timing } from './job-timing.tsx';
import { compileSegment, copyBlockers, exportText, inspect } from '../shared/content.ts';
import { defaultBrief, moduleNames, templates, type Project, type Stage, type Segment, type Issue } from '../shared/schema.ts';
import { SellingPoints } from './selling-points.tsx';
import { pendingScripts } from '../shared/script-freshness.ts';
import { currentScriptIssues, scriptIssueLocation } from '../shared/script-issues.ts';
import { analysisAttention } from '../shared/selling-points.ts';
import { detailedIssueLocation, issueLocation, stableIssue, syncPlanSummary } from '../shared/repair.ts';
import { replaceScriptSegment, syncScript } from '../shared/script-segment.ts';
import { ScriptEditor } from './script-editor.tsx';
import { PromptWorkspace, PromptPreview } from './prompt-workspace.tsx';
import { ModelStatus, type ModelSelection } from './model-status.tsx';
import { deliveryIssues } from '../shared/delivery-review.ts';
import { DeliveryReview, storedIssueIndex } from './delivery-review.tsx';
import { File, FileText, Package, Lightbulb, Check, Sun, Moon } from '@phosphor-icons/react';
import brandQuote from '../assets/brand-quote.png';
import './theme.css';

const steps = ['商品与素材', '商品卖点', '选择方向', '脚本与分镜', '提示词与解释', '检查与导出'];
const descriptions = ['先告诉我，你卖的是什么。', 'AI 已整理好卖点，合适就直接继续。', '找对人，讲对场景，突出一个买点。', '时间服务于表达，不套固定四镜头。', '指令写具体，也解释为什么。', '核对内容，再带走完整提示词。'];
const roles = { product: '商品', person: '人物', scene: '场景', other: '其他' } as const;
type Section = 'brief' | 'analysis' | 'directions' | 'scripts' | 'prompts' | 'creationName' | 'sellingPointIds';
type ProjectItem = { revision: number; id: string; productId: string; name: string; creationName: string; updatedAt: string; stale: Stage[]; deliveryStatus?: 'draft' | 'needs-fixes' | 'ready' };
const stageOrder: Stage[] = ['analysis', 'directions', 'scripts', 'prompts', 'audit'];
const ready = (p: Project, stage: Stage) => !stageOrder.slice(0, stageOrder.indexOf(stage) + 1).some(s => p.stale.includes(s)) && ({ analysis: !!p.analysis, directions: !!p.directions.length, scripts: !!p.scripts.length, prompts: !!p.plans.length, audit: !!p.audit && p.audit.revision === p.revision })[stage];
// Reading saved work is independent of whether it is ready to regenerate/export.
const hasResult = (p: Project, stage: Stage) => ({ analysis: !!p.analysis, directions: !!p.directions.length, scripts: !!p.scripts.length, prompts: !!p.plans.length, audit: !!p.audit && !p.stale.includes('audit') })[stage];
const canBrowseNext = (p: Project, stage: Stage) => hasResult(p, stage) || stage === 'audit' && !!p.plans.length && !ready(p, 'prompts');
type Job = { target?: { directionId: string; segmentId: string }; id: string; projectId: string; stage: Stage; status: string; message: string; auditScope?: 'scripts'; elapsedMs?: number; inputRevision?: number; previewScripts?: Project['scripts']; previewPrompts?: Project['plans']; metrics?: Timing[]; connectMs?: number | null; selection?: ModelSelection | null; retryOptions?: Record<string, unknown>; smartFlow?: boolean };
const stageNames = { analysis: '提炼商品卖点', directions: '策划内容方向', scripts: '编写脚本', prompts: '细化提示词', audit: '检查内容' };
function StepIcon({ index }: { index: number }) { const Icon = index === 0 ? Package : index < 3 ? Lightbulb : index === 3 ? File : FileText; return <Icon size={20} aria-hidden className="nav-icon" />; }
async function api<T>(url: string, method = 'GET', value?: unknown): Promise<T> {
  const r = await fetch(url, { method, headers: value === undefined ? {} : { 'Content-Type': 'application/json' }, body: value === undefined ? undefined : JSON.stringify(value) });
  const data = await r.json(); if (!r.ok) throw Object.assign(new Error(data.message || '操作未完成，请重试。'), { stage: data.stage, issues: data.issues }); return data;
}
function Field({ label, value, onChange, hint, rows = 2 }: { label: string; value: string; onChange: (s: string) => void; hint?: string; rows?: number }) { return <label className="field"><span>{label}</span><textarea aria-label={label} rows={rows} value={value} onChange={e => onChange(e.target.value)} />{hint && <small>{hint}</small>}</label>; }
function NumberField({ label, value, onChange, min = 0, max = 600 }: { label: string; value: number; onChange: (n: number) => void; min?: number; max?: number }) { return <label className="field small-field"><span>{label}</span><input aria-label={label} type="number" min={min} max={max} step="0.5" value={value} onChange={e => onChange(Number(e.target.value))} /></label>; }

function AssetRole({ asset, onSave }: { asset: Project['assets'][number]; onSave: (role: Project['assets'][number]['role']) => Promise<unknown> }) {
  const [role, setRole] = useState(asset.role), [saving, setSaving] = useState(false);
  useEffect(() => setRole(asset.role), [asset.role]);
  return <><label className="field"><span>图片用途</span><select aria-label={`修改图片用途：${asset.label}`} value={role} disabled={saving} onChange={e => setRole(e.target.value as typeof role)}>{Object.entries(roles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>{role !== asset.role && <div><small>尚未保存。改变商品图用途会影响事实依据和图片关联；已有内容仍可查看。</small><button disabled={saving} onClick={async () => { setSaving(true); try { await onSave(role); } finally { setSaving(false); } }}>保存图片用途</button><button disabled={saving} className="text-button" onClick={() => setRole(asset.role)}>取消</button></div>}</>;
}

function Workbench() {
  const [project, setWorkingProject] = useState<Project | null>(null), [projects, setProjects] = useState<ProjectItem[]>([]), [step, setStep] = useState(0);
  const savedProject = useRef<Project | null>(null);
  const drafts = useRef(new Map<string, Map<Section, { value: unknown; base: unknown; step: number }>>());
  const fieldFor = (section: Section) => section === 'prompts' ? 'plans' : section;
  const sectionLabels: Record<Section, string> = { brief: '商品资料与时长', analysis: '商品卖点', directions: '方向与方案选用', scripts: '脚本分镜', prompts: '提示词', creationName: '创作名称', sellingPointIds: '卖点选用' };
  function setProject(p: Project | null) { savedProject.current = p; setWorkingProject(p); }
  const [dirty, setDirty] = useState<Section | null>(null), dirtyRef = useRef<Section | null>(null);
  const [busy, setBusy] = useState(false), [job, setJob] = useState<Job | null>(null), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [sourceUrl, setSourceUrl] = useState(''), [sourceText, setSourceText] = useState(''), [uploadRole, setUploadRole] = useState<keyof typeof roles>('product');
  const [notes, setNotes] = useState(false), [generic, setGeneric] = useState(false), [instruction, setInstruction] = useState(''), [history, setHistory] = useState<number[]>([]), [planIndex, setPlanIndex] = useState(0);
  const [promptLayout, setPromptLayout] = useState<'segments' | 'whole'>('segments');
  const [uploadLabel, setUploadLabel] = useState(''), [uploadDescription, setUploadDescription] = useState('');
  const [theme, setTheme] = useState(() => localStorage.getItem('ecommerce-theme') === 'dark' ? 'dark' : 'light');
  const [manual, setManual] = useState(false), [management, setManagement] = useState(false), [rewrite, setRewrite] = useState<Record<string, string>>({});
  const [factDraft, setFactDraft] = useState<Record<string, string>>({});
  const [newCreation, setNewCreation] = useState<string | null>(null);
  const [flowStarted, setFlowStarted] = useState<number | null>(null);
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const [focusedIssue, setFocusedIssue] = useState<Issue | null>(null);
  useEffect(() => { setFocusedIssue(null); }, [project?.id, project?.revision]);
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('ecommerce-theme', theme); }, [theme]);
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, [step, project?.id]);
  useEffect(() => { if (!focusTarget) return; const element = document.getElementById(focusTarget); if (element) { let ancestor: HTMLElement | null = element.parentElement; while (ancestor) { if (ancestor instanceof HTMLDetailsElement) ancestor.open = true; ancestor = ancestor.parentElement; } if (!focusedIssue) element.querySelectorAll<HTMLDetailsElement>('details.advanced').forEach(d => { d.open = true; }); element.scrollIntoView({ block: 'center' }); element.focus({ preventScroll: true }); } setFocusTarget(null); }, [focusTarget, step, planIndex]);
  useEffect(() => { if (project) { const paused = localStorage.getItem(`ecommerce-paused-${project.id}`); if (paused) setStep(paused === 'directions' ? 2 : 1); } }, [project?.id]);
  const products = [...new Map([...projects].reverse().map(p => [p.productId, p])).values()].reverse();
  const creations = projects.filter(p => p.productId === project?.productId);
  const legacyImages = !!project?.analysis && project.analysis.imageReadings === undefined && project.assets.some(a => a.role === 'product');
  const running = busy || !!job && ['running', 'queued'].includes(job.status);
  async function attempt<T,>(fn: () => Promise<T>) { setError(''); setBusy(true); try { return await fn(); } catch (e) { const failure = e as Error & { stage?: string; issues?: Issue[] }; setError(failure.message); if (failure.stage === 'analysis') { setStep(1); requestAnimationFrame(() => document.getElementById('selling-points-attention')?.focus()); } else if (failure.stage === 'scripts' && failure.issues?.[0] && project) { const target = scriptIssueLocation(project, failure.issues[0]); setError(`${target.label}：${failure.message}`); locateScriptIssue(failure.issues[0]); } } finally { setBusy(false); } }
  function locateScriptIssue(issue: Issue) { if (!project) return; const target = scriptIssueLocation(project, issue); if (target.index >= 0) setPlanIndex(target.index); if (target.step !== 3) setManual(true); setStep(target.step); setFocusTarget(target.elementId); }
  const loadList = async () => setProjects(await api('/api/projects'));
  async function load(id: string) { parkDraft(); const p = await api<Project>(`/api/projects/${id}`); setProject(p); setFlowStarted(Number(localStorage.getItem(`ecommerce-flow-start-${id}`)) || null); setDirty(null); dirtyRef.current = null; setHistory([]); setPlanIndex(0); setInstruction(''); setSourceUrl(''); setSourceText(''); setNewCreation(null); setRewrite({}); setNotice(''); localStorage.setItem('ecommerce-project', id);
    const latest = await api<Job | null>(`/api/projects/${id}/jobs/latest`);
    setJob(latest);
    if (latest && ['queued', 'running'].includes(latest.status)) { localStorage.setItem(`ecommerce-job-${id}`, latest.id); if (latest.smartFlow) localStorage.setItem(`ecommerce-flow-${id}`, latest.id); }
  }
  useEffect(() => { void attempt(async () => { await loadList(); const id = localStorage.getItem('ecommerce-project'); if (id) { try { await load(id); } catch { localStorage.removeItem('ecommerce-project'); } } }); }, []);
  useEffect(() => {
    if (!job || !['failed', 'cancelled'].includes(job.status)) return;
    setStep(job.stage === 'analysis' ? 0 : job.stage === 'directions' ? (manual ? 2 : 0) : job.stage === 'scripts' || job.auditScope === 'scripts' ? 3 : job.stage === 'prompts' ? 4 : 5);
  }, [job?.id, job?.status]);
  useEffect(() => {
    if (!job || !['queued', 'running'].includes(job.status) && localStorage.getItem(`ecommerce-flow-${job.projectId}`) !== job.id) return;
    let disposed = false, polling = false, complete = false;
    const poll = async () => {
      if (polling || complete) return; polling = true;
      try {
        const next = await api<Job>(`/api/projects/${job.projectId}/jobs/${job.id}`);
        if (disposed) return;
        setJob(next);
        if (['queued', 'running'].includes(next.status)) return;
        complete = true; setBusy(true);
        const fresh = await api<Project>(`/api/projects/${job.projectId}`);
        if (disposed) return;
        if (!dirtyRef.current) { setProject(fresh); await loadList(); }
        setNotice(next.message);
        if (next.stage === 'scripts' && next.status === 'succeeded' && typeof next.retryOptions?.rewriteDirectionId === 'string') { const index = fresh.scripts.findIndex(p => p.directionId === next.retryOptions!.rewriteDirectionId); if (index >= 0) setPlanIndex(index); }
        const flow = localStorage.getItem(`ecommerce-flow-${job.projectId}`) === job.id;
        if (next.status !== 'succeeded') { setNotice(''); localStorage.removeItem(`ecommerce-job-${job.projectId}`); localStorage.removeItem(`ecommerce-flow-${job.projectId}`); return; }
        if (flow && !dirtyRef.current && ['analysis', 'directions'].includes(next.stage)) {
          const issues = inspect(fresh, next.stage).filter(i => i.severity === 'blocker');
          if (issues.length) { localStorage.removeItem(`ecommerce-flow-${job.projectId}`); localStorage.setItem(`ecommerce-paused-${job.projectId}`, next.stage); setStep(next.stage === 'analysis' ? 1 : 2); setError(issues[0].message + ' ' + issues[0].suggestion); return; }
          localStorage.removeItem(`ecommerce-paused-${job.projectId}`);
          await launch(fresh, next.stage === 'analysis' ? 'directions' : 'scripts', {}, true); return;
        }
        localStorage.removeItem(`ecommerce-flow-${job.projectId}`); localStorage.removeItem(`ecommerce-job-${job.projectId}`);
        localStorage.removeItem(`ecommerce-paused-${job.projectId}`);
        setStep(next.auditScope === 'scripts' ? 3 : ({ analysis: 1, directions: 2, scripts: 3, prompts: 4, audit: 5 } as const)[next.stage]);
      } catch (e) { if (!disposed) { localStorage.removeItem(`ecommerce-flow-${job.projectId}`); setError((e as Error).message); } }
      finally { polling = false; if (complete && !disposed) setBusy(false); }
    };
    const timer = setInterval(() => void poll(), 1000); void poll();
    return () => { disposed = true; clearInterval(timer); };
  }, [job?.id]);
  function parkDraft() {
    // Navigation leaves edits in the session, never in the persisted project.
    setWorkingProject(savedProject.current); setDirty(null); dirtyRef.current = null;
  }
  function edit(section: Section, mutate: (p: Project) => void) {
    const saved = savedProject.current;
    if (!saved || !project) return;
    const next = structuredClone(dirty === section ? project : saved);
    const cached = drafts.current.get(saved.id)?.get(section);
    if (cached && JSON.stringify(cached.base) !== JSON.stringify(saved[fieldFor(section)])) {
      setError('这一区域有一份与旧版本对应的草稿。请在上方查看并复制保留，或明确放弃旧草稿后再修改；不会自动覆盖。');
      return;
    }
    if (dirty !== section && cached && JSON.stringify(cached.base) === JSON.stringify(saved[fieldFor(section)])) Object.assign(next, { [fieldFor(section)]: structuredClone(cached.value) });
    mutate(next);
    const entries = drafts.current.get(saved.id) || new Map();
    const changed = JSON.stringify(next[fieldFor(section)]) !== JSON.stringify(saved[fieldFor(section)]);
    if (changed) entries.set(section, { value: structuredClone(next[fieldFor(section)]), base: structuredClone(saved[fieldFor(section)]), step });
    else entries.delete(section);
    drafts.current.set(saved.id, entries);
    setWorkingProject(next); setDirty(changed ? section : null); dirtyRef.current = changed ? section : null;
  }
  function resumeDraft(section: Section) {
    const saved = savedProject.current, entry = saved && drafts.current.get(saved.id)?.get(section);
    if (!saved || !entry) return;
    if (JSON.stringify(entry.base) !== JSON.stringify(saved[fieldFor(section)])) {
      setError('这份草稿对应的原内容已有更新，未自动覆盖。请先复制保留草稿，再放弃旧草稿后重新调整。');
      return;
    }
    setWorkingProject({ ...saved, [fieldFor(section)]: structuredClone(entry.value) });
    setDirty(section); dirtyRef.current = section; setStep(entry.step); setPlanIndex(0);
    if ([1, 2].includes(entry.step)) setManual(true);
  }
  function discardDraft(section: Section) {
    if (!project) return;
    drafts.current.get(project.id)?.delete(section);
    if (dirty === section) parkDraft();
    setNotice('已放弃这项未保存调整，原成果没有变化。');
  }
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if ([...drafts.current.values()].some(d => d.size)) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  async function save(explicit = false) {
    if (!project || !dirty) return savedProject.current;
    if (!explicit && project.scripts.length) throw new Error('这项操作不会自动提交未保存调整。请先点“保存修改”，或“查看已保存成果”后继续。');
    const value = dirty === 'prompts' ? project.plans : project[dirty];
    const next = await api<Project>(`/api/projects/${project.id}`, 'PATCH', { expectedRevision: project.revision, section: dirty, value });
    drafts.current.get(project.id)?.delete(dirty);
    setProject(next); setDirty(null); dirtyRef.current = null; await loadList();
    if (next.revision !== project.revision && next.stale.length && next.scripts.length) setNotice('修改已保存。需要更新：' + next.stale.map(s => stageNames[s]).join('、') + '。旧稿仍可查看；更新并检查通过后恢复复制与导出。');
    return next;
  }
  async function saveScriptSegment(directionId: string, segmentId: string) {
    if (!project || dirty && dirty !== 'scripts') throw new Error('请先保存当前其他资料修改。');
    const segment = project.scripts.find(p => p.directionId === directionId)?.segments.find(s => s.id === segmentId);
    if (!segment) throw new Error('本段已不存在，请重新选择。');
    const next = await api<Project>(`/api/projects/${project.id}/script-segment`, 'PATCH', { expectedRevision: project.revision, directionId, segment });
    const working = structuredClone(project);
    if (next.revision !== project.revision) {
      replaceScriptSegment(working, directionId, segment);
      syncPlanSummary(working, directionId);
    }
    const remaining = JSON.stringify(working.scripts) !== JSON.stringify(next.scripts);
    setProject(next);
    if (remaining) {
      drafts.current.get(next.id)?.set('scripts', { value: structuredClone(working.scripts), base: structuredClone(next.scripts), step: 3 });
      setWorkingProject({ ...next, scripts: working.scripts });
    } else if (dirty === 'scripts') drafts.current.get(next.id)?.delete('scripts');
    setDirty(remaining ? 'scripts' : null); dirtyRef.current = remaining ? 'scripts' : null;
    await loadList();
    return { next, remaining };
  }
  async function segmentAction(directionId: string, segmentId: string, instruction?: string): Promise<string> {
    const result = await attempt(async () => {
      const { next, remaining } = await saveScriptSegment(directionId, segmentId);
      if (instruction !== undefined) {
        if (remaining) return '本段已保存；其他段落仍有未保存修改。请先点上方“保存脚本修改”，再调整本段。';
        await launch(next, 'scripts', { target: { directionId, segmentId }, instruction });
        return '正在调整本段，其他段落不重写。可在顶部取消任务。';
      }
      return '本段修改已保存，完整口播已同步。' + (remaining ? '其他修改仍未保存。' : '不会自动调用 AI；需要时再点击本段 AI 调整。');
    });
    return result || '操作未完成，本段输入保留，请查看顶部提示后重试。';
  }
  async function launch(p: Project, stage: Stage, options: Record<string, unknown> = {}, flow = false) {
    const next = await api<Job>(`/api/projects/${p.id}/jobs`, 'POST', { ...options, stage, inputRevision: p.revision, requestId: crypto.randomUUID(), parallelScripts: true, parallelPrompts: true, smartFlow: flow });
    localStorage.setItem(`ecommerce-job-${p.id}`, next.id);
    if (flow) localStorage.setItem(`ecommerce-flow-${p.id}`, next.id);
    setJob(next); setNotice('');
    if (flow) setStep(stage === 'scripts' ? 3 : 0);
  }
  async function retryJob() {
    await attempt(async () => {
      if (!job || !['failed', 'cancelled'].includes(job.status)) return;
      if (!job.retryOptions && job.stage !== 'analysis') throw new Error('这份旧任务没有保存完整调整要求。请回到原方案或原段落重新发起，避免重写错误范围。');
      const p = await save(); if (!p || p.id !== job.projectId) return;
      await launch(p, job.stage, job.retryOptions || {}, job.smartFlow ?? (!manual && job.stage === 'analysis'));
    });
  }
  async function toggleScript(directionId: string) {
    edit('directions', p => { const d = p.directions.find(d => d.id === directionId); if (d) d.selected = !d.selected; });
    setNotice('方案选用尚未保存。保存后才改变本次生成与导出的范围，原成果不变。');
  }
  async function startSmart() {
    await attempt(async () => {
      const p = await save(); if (!p) return;
      if (ready(p, 'scripts') && !legacyImages) { setStep(3); return; }
      if (ready(p, 'analysis') && analysisAttention(p).length && !legacyImages) { localStorage.setItem(`ecommerce-paused-${p.id}`, 'true'); setStep(1); setError('请先补充下面这一项商品信息，之后会自动继续策划。'); return; }
      const stage = legacyImages || !ready(p, 'analysis') ? 'analysis' : !ready(p, 'directions') ? 'directions' : 'scripts';
      const started = Date.now(); setFlowStarted(started); localStorage.setItem(`ecommerce-flow-start-${p.id}`, String(started));
      await launch(p, stage, {}, true);
    });
  }
  async function revise(stage: 'directions' | 'scripts', directionId: string) {
    await attempt(async () => { const p = await save(true); if (!p) return; const text = rewrite[directionId]?.trim(); if (!text) throw new Error('写一句希望怎么改，例如：面向早八上班族，开头更直接。'); await launch(p, stage, { rewriteDirectionId: directionId, instruction: text }); });
  }
  async function applyDirection(directionId: string) {
    await attempt(async () => { const p = await save(true); if (!p) return; await launch(p, 'scripts', { rewriteDirectionId: directionId, instruction: '按此方向最新保存的类型、钩子、表现方式和内容安排更新这一套脚本；其他脚本不变。' }); setStep(3); });
  }
  async function replanAll() {
    if (!confirm('这会根据商品资料重新策划全部方向，替换当前方向。只想应用刚才的修改，请取消并使用“保存并按此方向更新这套脚本”。旧稿保留，但需更新。')) return;
    await generate('directions');
  }
  async function deleteProject(whole: boolean) {
    if (!project) return;
    await attempt(async () => {
      const p = await save(); if (!p) return;
      const list = await api<ProjectItem[]>('/api/projects');
      const members = list.filter(x => x.productId === p.productId);
      if (!confirm(whole ? `删除“${p.brief.name}”的 ${members.length} 次创作：${members.map(x => x.creationName).join('、')}？移入本机回收目录，原始素材不变。` : `删除“${p.creationName}”？同商品其他创作不变，移入本机回收目录。`)) return;
      const result = await api<{ recoveryPath: string }>(`/api/projects/${p.id}${whole ? '/product' : ''}`, 'DELETE', { confirmName: p.brief.name, expectedRevision: p.revision, ...(whole ? { members: members.map(x => ({ id: x.id, revision: x.revision })) } : {}) });
      setProject(null); setDirty(null); dirtyRef.current = null; setJob(null); setManagement(false); localStorage.removeItem('ecommerce-project'); await loadList();
      setNotice('已移入本机回收目录，原始素材未删除。恢复位置：' + result.recoveryPath);
    });
  }
  async function generate(stage: Stage, target?: { directionId: string; segmentId: string }, requirement = instruction) {
    await attempt(async () => { if (stage === 'audit') parkDraft(); const p = stage === 'audit' ? savedProject.current : await save(true); if (!p) return; await launch(p, stage, { ...(target ? { target } : {}), instruction: requirement }); });
  }
  async function copy(text: string) { const blocked = savedProject.current ? copyBlockers(savedProject.current) : []; if (blocked.length) { setError(blocked.slice(0, 3).join('；')); return; } try { await navigator.clipboard.writeText(text); setNotice('已复制已保存版本，不包含未保存调整。使用前请核对商品事实和素材对应关系。'); } catch { setError('浏览器未允许剪贴板操作，可下载TXT后复制。'); } }
  async function download(format: 'md' | 'txt', kind?: 'scripts') { await attempt(async () => { parkDraft(); const p = savedProject.current; if (!p) return; const result = await api<{ filename: string; text: string; localPath: string }>(`/api/projects/${p.id}/exports`, 'POST', { expectedRevision: p.revision, format, includeNotes: notes, generic, promptLayout, saveLocal: true, ...(kind ? { kind } : {}) }); const url = URL.createObjectURL(new Blob([result.text], { type: 'text/plain;charset=utf-8' })); const a = document.createElement('a'); a.href = url; a.download = result.filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); setNotice(`文字文件已保存到本机：${result.localPath}。也已发起浏览器下载；若未弹出，请使用这份本机文件。`); }); }
  async function upload(file: File, role = uploadRole, label = uploadLabel || file.name, description = uploadDescription, binding?: { directionId: string; segmentId: string; key: string }) { return await attempt(async () => { if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8000000) throw new Error('只接受8MB以内的PNG、JPEG或WebP图片。'); const p = await save(); if (!p) return; const base64 = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onerror = reject; reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.readAsDataURL(file); }); const next = await api<Project>(`/api/projects/${p.id}/assets`, 'POST', { expectedRevision: p.revision, role, label, description, base64, binding }); setProject(next); setNotice(binding ? '图片已上传并绑定，说明已加入参考限定。原分镜不自动重写；请核对作用并重新检查。' : '图片已添加。'); return next; }); }
  const segmentEdit = (i: number, mutate: (s: Segment) => void, section: Section = 'prompts') => edit(section, p => mutate(p.plans[planIndex].segments[i]));
  const issues = project ? [...inspect(project, step < 2 ? 'analysis' : step === 2 ? 'directions' : step === 3 ? 'scripts' : 'prompts'), ...(project.audit?.issues || [])].filter((item, index, all) => all.findIndex(x => x.path === item.path && x.message === item.message) === index) : [];
  const scriptProblems = project && project.scripts.length ? [...inspect(project, 'scripts').filter(i => i.severity === 'blocker'), ...currentScriptIssues(project)].filter((item, index, all) => all.findIndex(x => x.path === item.path && x.message === item.message) === index) : [];
  const exportBlocked = !!savedProject.current && copyBlockers(savedProject.current).length > 0;
  function locatePromptIssue(issue: Issue) { if (!project) return; const target = detailedIssueLocation(project, issue); if (target.index < 0) { locateScriptIssue(issue); return; } setFocusedIssue(issue); setPlanIndex(target.index); setPromptLayout('segments'); setStep(4); setFocusTarget(target.elementId); }
  function repairOneIssue(issue: Issue) { if (!project || dirty) return; const index = storedIssueIndex(project, issue); if (index < 0) { setNotice('这条提示请按原位说明处理，或先重新检查当前稿件。'); return; } void attempt(async () => { await launch(project, 'audit', { repair: true, repairIssueIndex: index }); }); }
  const plan = project?.plans[planIndex];
  const changeStep = (index: number) => void attempt(async () => {
    parkDraft();
    const p = savedProject.current;
    if (p && index > 0 && !(index === 5 ? p.plans.length : hasResult(p, stageOrder[index - 1]))) { setNotice('这一步还没有生成内容，请先完成前一步。'); return; }
    setStep(index); setPlanIndex(0);
  });
  async function supplementProduct(text: string, fromDraft = false) {
    let accepted = false;
    await attempt(async () => {
      const p = await save(); if (!p) return;
      const next = await api<Project>(`/api/projects/${p.id}/sources`, 'POST', { expectedRevision: p.revision, url: '', text, label: '用户补充或纠正的商品资料' });
      setProject(next);
      await launch(next, 'analysis', {}, fromDraft ? false : !manual); accepted = true;
    });
    return accepted;
  }
  async function continueStage(stage: Stage) {
    if (project && canBrowseNext(project, stage)) { await attempt(async () => { parkDraft(); const p = savedProject.current; if (p) { setStep(stageOrder.indexOf(stage) + 1); setPlanIndex(0); } }); return; }
    if (step === 1 && project) {
      if (!project.analysis || project.stale.includes('analysis')) { await generate('analysis'); return; }
      if (analysisAttention(project).length) { document.getElementById('selling-points-attention')?.focus(); return; }
    }
    if (!dirty && project && ready(project, stage)) { setStep(stageOrder.indexOf(stage) + 1); return; }
    await generate(stage);
  }

  return <div className="shell">
    <aside className="sidebar">
      <div className="brand"><img className="brand-mark" src={brandQuote} alt="" /><div>电商视频提示词<small>内容创作工作台</small></div></div>
      <button className="new-project" disabled={running} onClick={() => void attempt(async () => { parkDraft(); const p = await api<Project>('/api/projects', 'POST', { brief: defaultBrief }); await load(p.id); await loadList(); setStep(0); })}>＋ 新建商品项目</button>
      <label className="project-picker"><span>商品项目 · {products.length}</span><select aria-label="切换商品项目" value={project?.productId || ''} disabled={running} onChange={e => { const id = projects.find(p => p.productId === e.currentTarget.value)?.id; if (id) void attempt(async () => { await load(id); setStep(0); }); }}><option value="" disabled>选择一个商品</option>{products.map(p => <option key={p.productId} value={p.productId}>{p.name}</option>)}</select></label>
      {project && <section className="creation-manager" aria-label="商品创作管理">
        <div className="creation-title"><span>这个商品的创作</span><button className="text-button" disabled={running} onClick={() => { let n = 1; const names = new Set(creations.map(c => c.creationName.replace(/\s/g, ''))); while (names.has(`创作${n}`)) n++; setNewCreation(`创作 ${n}`); }}>＋ 新建创作</button></div>
        {newCreation !== null && <div className="creation-form"><label className="field"><span>新创作名称</span><input aria-label="新创作名称" maxLength={120} value={newCreation} onChange={e => setNewCreation(e.target.value)} /></label><small>复用当前商品资料和有效分析，旧成果不变。</small><div className="button-row"><button className="primary" disabled={running || !newCreation.trim()} onClick={() => void attempt(async () => { const p = await save(); if (!p) return; const next = await api<Project>(`/api/projects/${p.id}/creations`, 'POST', { expectedRevision: p.revision, name: newCreation }); await load(next.id); await loadList(); setStep(manual && next.analysis ? 1 : 0); })}>开始创作</button><button onClick={() => setNewCreation(null)}>取消</button></div></div>}
        <div className="creation-list">{creations.map(c => <button key={c.id} className={c.id === project.id ? 'current' : ''} aria-pressed={c.id === project.id} disabled={running} onClick={() => void attempt(async () => { await load(c.id); setStep(0); })}><FileText size={21} aria-hidden /><span className="creation-copy"><span>{c.creationName}</span><small>{c.deliveryStatus === 'ready' ? '可导出' : c.deliveryStatus === 'needs-fixes' ? '待修正' : '继续创作'} · {new Date(c.updatedAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })}</small></span></button>)}</div>
      </section>}
      <button className="text-button" disabled={running || !project} onClick={() => setManagement(!management)}>管理商品与创作</button>
      <button className="text-button" disabled={running} onClick={() => { parkDraft(); if (project) localStorage.removeItem(`ecommerce-paused-${project.id}`); setManual(!manual); if (manual && [1, 2].includes(step)) setStep(0); }}>{manual ? '返回智能创作' : '我想自己调整策划'}</button>
      <nav aria-label="创作步骤">{(manual ? steps.map((label, index) => ({ label, index })) : [{ label: '商品资料', index: 0 }, { label: '脚本方案', index: 3 }, { label: '提示词与导出', index: 4 }]).map(({label, index}, position) => <button key={label} className={`step ${step === index ? 'active' : ''}`} disabled={!project || running || index > 0 && !(index === 5 ? project.plans.length : hasResult(project, stageOrder[index - 1]))} aria-current={step === index ? 'step' : undefined} onClick={() => changeStep(index)}><StepIcon index={index} /><span className="step-number">{String(position + 1).padStart(2, '0')}</span><span>{label}</span>{project && index > 0 && ready(project, stageOrder[index - 1]) && <Check aria-hidden className="step-done" />}</button>)}</nav>
      <div className="sidebar-note"><p>把产品卖点，写成看得懂的购买理由。</p><small>只产出文字提示词<br />不生成、播放或编辑视频</small></div>
    </aside>
    <div className="workspace">
      <header className="topbar"><span>{project ? `${project.brief.name} / ${project.creationName}` : '开始一个商品项目'}</span><div><div className="theme-switch" aria-label="界面风格"><button aria-pressed={theme === 'light'} onClick={() => setTheme('light')}><Sun size={15} aria-hidden />浅色</button><button aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}><Moon size={15} aria-hidden />深色</button></div><span className="save-state">{dirty ? '有修改待保存' : project ? `本机已保存 · v${project.revision}` : '资料保存在本机'}</span>{dirty && <button disabled={running} onClick={() => void attempt(() => save(true))}>保存修改</button>}</div></header>
      <ModelStatus selection={job?.selection} running={running} />
      {job && ['failed', 'cancelled'].includes(job.status) && <section className="banner error job-recovery" aria-label="任务恢复"><div><strong>{stageNames[job.stage]}{job.status === 'cancelled' ? '已取消' : '未完成'}</strong><p>{job.message}</p>{job.selection && <small>本次实际模型：{job.selection.model} · {job.selection.reasoningEffort || '默认推理设置'}。</small>}<p>商品资料与已有成果保留，无需新建项目。{job.target ? '重试只处理原来的这一段。' : job.retryOptions?.rewriteDirectionId ? '重试只处理原来的这一套方案。' : '重试从本步继续，不重做已完成步骤。'}</p></div><button disabled={running} onClick={() => void retryJob()}>重试本步</button></section>}
      {project && !!drafts.current.get(project.id)?.size && <section className="banner" aria-label="未保存调整"><div><strong>{dirty ? '正在调整草稿，尚未应用' : '正在查看已保存成果'}</strong><p>切换页面不会保存。检查、复制和下载使用已保存版本，不包含以下调整。草稿仅在本次打开页面期间保留。</p>{[...drafts.current.get(project.id)!.entries()].map(([section, entry]) => <div key={section}><span>{sectionLabels[section]} · 未保存 </span><button disabled={running} onClick={() => resumeDraft(section)}>继续编辑{sectionLabels[section]}</button><button disabled={running} onClick={() => discardDraft(section)}>放弃{sectionLabels[section]}调整</button>{JSON.stringify(entry.base) !== JSON.stringify(savedProject.current?.[fieldFor(section)]) && <details><summary>原内容已更新，查看保留的草稿</summary><pre>{JSON.stringify(entry.value, null, 2)}</pre></details>}</div>)}{dirty && <><p>明确保存后，受影响的后续步骤将提示待更新；未改动的原稿仍保留。</p><button disabled={running} onClick={parkDraft}>查看已保存成果</button></>}</div></section>}
      {error && <div className="banner error" role="alert"><span>{error}</span><button onClick={() => setError('')}>关闭</button></div>}
      {notice && <div className="banner" role="status"><span>{notice}</span><button onClick={() => setNotice('')}>关闭</button></div>}
      {job && ['queued', 'running'].includes(job.status) && <div className="banner processing" role="status"><span className="spinner" /><span>{({ analysis: '正在提炼商品卖点', directions: '正在策划内容方向', scripts: '正在编写脚本', prompts: '正在细化提示词', audit: '正在检查与修正' })[job.stage]}：{job.message} 本步已用时 {Math.round((job.elapsedMs || 0) / 1000)} 秒{flowStarted && localStorage.getItem(`ecommerce-flow-${job.projectId}`) ? `；本次策划累计 ${Math.round((Date.now() - flowStarted) / 1000)} 秒` : ''}；已有成果保留。</span><button onClick={() => void attempt(async () => { localStorage.removeItem(`ecommerce-flow-${job.projectId}`); localStorage.removeItem(`ecommerce-paused-${job.projectId}`); setJob(await api(`/api/projects/${job.projectId}/jobs/${job.id}/cancel`, 'POST', {})); })}>取消本次任务</button></div>}
      {!project ? <main className="welcome"><span className="eyebrow">从商品事实开始</span><h1>让卖点<br />成为购买理由。</h1><p>给商品资料，AI 帮你找购买理由、设计开头并写出多套脚本分镜。挑喜欢的调整，需要时再展开高密度提示词。</p><button className="primary" disabled={busy} onClick={() => void attempt(async () => { const p = await api<Project>('/api/projects', 'POST', { brief: defaultBrief }); await load(p.id); await loadList(); setStep(0); })}>创建第一个商品项目</button><div className="welcome-flow"><span>商品事实</span><b>→</b><span>内容方向</span><b>→</b><span>分段提示词＋注释</span></div><small>使用你已有的Codex AI。商品文字即可开始，参考图片和人物描述可按需补充。</small></main> : <main className="content">
        <div className="page-heading"><div><span className="eyebrow">{manual ? `第 ${step + 1} 步 / 共 6 步` : step === 0 ? '01 / 商品资料' : step < 4 ? '02 / 脚本方案' : '03 / 提示词与导出'}</span><h1>{step === 1 ? '这款商品，重点卖什么？' : !manual && step === 3 ? '挑一套你想拍的' : steps[step]}</h1><p>{descriptions[step]}</p></div><span className="model-label">Seedance 2.5 优先适配<br /><small>只输出提示词</small></span></div>
        {step !== 1 && step < 5 && project.audit?.issues.some(i => i.severity === 'blocker') && <details className="quiet-note"><summary>当前内容有待核实项，展开查看依据问题</summary>{project.audit.issues.filter(i => i.severity === 'blocker').map((issue, i) => <p key={i}><strong>{issue.message}</strong><br />{issue.suggestion}</p>)}</details>}
        {legacyImages && <section className="quiet-note"><strong>可以用新版重新策划</strong><p>这份旧分析还没有包装文字依据。重新读取图片后，AI 可以利用清晰的包装信息策划更多表达；原稿会保留在历史中。</p><button disabled={running} onClick={() => void startSmart()}>重新读图并策划脚本</button></section>}
        {management && <section className="panel" aria-label="项目管理"><h2>管理商品与创作</h2><p>当前商品：{project.brief.name} · 共 {creations.length} 次创作</p><form onSubmit={e => { e.preventDefault(); const name = new FormData(e.currentTarget).get('name'); void attempt(async () => { const p = await save(); if (!p) return; setProject(await api(`/api/projects/${p.id}`, 'PATCH', { expectedRevision: p.revision, section: 'creationName', value: name })); await loadList(); setNotice('创作名称已保存。'); }); }}><label className="field"><span>本次创作名称</span><input key={project.id + project.creationName} name="name" required maxLength={120} defaultValue={project.creationName} /></label><button disabled={running}>保存名称</button></form><div className="button-row"><button className="danger" disabled={running} onClick={() => void deleteProject(false)}>删除本次创作</button><button className="danger" disabled={running} onClick={() => void deleteProject(true)}>删除整个商品项目</button><button onClick={() => setManagement(false)}>收起管理</button></div><small>删除进入本机回收目录，不动原始素材。修改商品名称在资料页，创作名称可在这里修改。</small></section>}
        {!running && job && <JobTiming metrics={job.metrics} connectMs={job.connectMs} />}
        {job?.stage === 'prompts' && running && !!job.previewPrompts?.length && <PromptPreview project={project} plans={job.previewPrompts} />}
        {job?.stage === 'scripts' && running && !!job.previewScripts?.length && <section className="panel" aria-label="已完成方案预览"><h2>先看看已经写好的</h2><p className="muted">其余方案仍在生成。这些是只读预览，整批保存并检查后才能导出。</p>{job.previewScripts.map(p => <article className="script-preview" key={p.directionId}><h3>{project.directions.find(d => d.id === p.directionId)?.title}</h3><p>{p.script}</p></article>)}</section>}
        <fieldset disabled={running} className="editing-area">
          {step === 0 && !management && <details className="creation-settings"><summary>本次创作：{project.creationName} · 修改名称</summary><form onSubmit={e => { e.preventDefault(); const name = new FormData(e.currentTarget).get('creationName'); void attempt(async () => { const p = await save(); if (p) { setProject(await api(`/api/projects/${p.id}`, 'PATCH', { expectedRevision: p.revision, section: 'creationName', value: name })); await loadList(); } }); }}><label className="field"><span>创作名称</span><input key={`${project.id}/${project.creationName}`} name="creationName" required maxLength={120} defaultValue={project.creationName} /></label><button type="submit">保存创作名称</button></form></details>}
          {step === 0 && <div className="columns"><section className="panel"><div className="panel-heading"><h2>这是什么商品？</h2><span>文字介绍即可开始</span></div>
            <div className="two-fields"><Field label="商品名称" rows={1} value={project.brief.name} onChange={v => edit('brief', p => { p.brief.name = v; })} /><Field label="型号 / 规格（可选）" rows={1} value={project.brief.variant} onChange={v => edit('brief', p => { p.brief.variant = v; })} /></div>
            <Field label="商品介绍" rows={7} value={project.brief.introduction} onChange={v => edit('brief', p => { p.brief.introduction = v; })} hint="写你确定的功能、结构和特点。有优惠或效果证据也请提供原文；不知道的不用补。" />
            <details className="advanced"><summary>从商品网页补充资料</summary><Field label="公开商品页面链接" rows={1} value={sourceUrl} onChange={setSourceUrl} /><Field label="页面无法读取时，可在这里粘贴正文" rows={3} value={sourceText} onChange={setSourceText} /><button onClick={() => void attempt(async () => { const p = await save(); if (!p) return; if (!sourceUrl.trim() && !sourceText.trim()) throw new Error('请填商品链接或粘贴介绍。'); setProject(await api(`/api/projects/${p.id}/sources`, 'POST', { expectedRevision: p.revision, url: sourceUrl, ...(sourceText ? { text: sourceText } : {}) })); setSourceUrl(''); setSourceText(''); })}>加入商品资料</button></details>
            {project.sources.map(s => <div className="source-row" key={s.id}><strong>{s.label}</strong><span className={`tag ${s.status === 'available' ? '' : 'warning'}`}>{s.status === 'available' ? '资料可用' : '无法读取'}</span><small>{s.error || (s.text.length + ' 字 · 将用于事实核对')}</small></div>)}
            <div className="divider" /><h2>希望怎样表达？</h2><label className="field"><span>视频表达偏好（可选）</span><select value={project.brief.creativeStyle || 'auto'} onChange={e => edit('brief', p => { p.brief.creativeStyle = e.target.value as Project['brief']['creativeStyle']; })}><option value="auto">交给 AI，搭配不同形式</option><option value="story">剧情带货：冲突、转折、解决</option><option value="hook">吸睛创意：产品相关的反差、悬念</option><option value="selling">直接带货：痛点、卖点演示、购买引导</option><option value="ugc">日常 UGC：自然口语、第一视角</option></select><small>表达偏好不增加商品事实；各方向仍可单独调整。时长由内容决定。</small></label><Field label="品牌调性" rows={2} value={project.brief.tone} onChange={v => edit('brief', p => { p.brief.tone = v; })} />
            <div className="two-fields"><label className="field"><span>整片时长</span><select value={project.brief.duration === null ? 'auto' : 'custom'} onChange={e => edit('brief', p => { p.brief.duration = e.target.value === 'auto' ? null : 30; })}><option value="auto">让AI按痛点表达建议</option><option value="custom">我来指定秒数</option></select></label>{project.brief.duration !== null && <NumberField label="目标秒数" min={3} value={project.brief.duration} onChange={v => edit('brief', p => { p.brief.duration = v; })} />}</div>
            {project.brief.duration !== null && project.brief.duration > 60 && <label className="check"><input type="checkbox" checked={project.brief.allowLong} onChange={e => edit('brief', p => { p.brief.allowLong = e.target.checked; })} />我明确需要超过一分钟，仍按每段最多15秒拆分</label>}
            <label className="field"><span>希望得到几套方案？</span><select value={project.brief.auxiliaryCount} onChange={e => edit('brief', p => { p.brief.auxiliaryCount = Number(e.target.value); })}>{[0, 1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n + 1} 套{n === 3 ? '（推荐）' : ''}</option>)}</select></label>
            <label className="check consent"><input type="checkbox" checked={project.brief.consent} onChange={e => edit('brief', p => { p.brief.consent = e.target.checked; })} /><span>同意将本项目商品文字、网页正文和选定参考图交给Codex AI分析与创作。使用现有账号和额度，资料不是完全离线处理。</span></label>
          </section><aside className="panel companion"><h2>参考素材 <span className="muted">可选</span></h2><p>告诉AI哪个是商品、哪个是人物。这里只接收图片，不处理视频。</p><label className="field"><span>这次图片用来参考</span><select value={uploadRole} onChange={e => setUploadRole(e.target.value as keyof typeof roles)}>{Object.entries(roles).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label><Field label="图片名称（可选）" value={uploadLabel} onChange={setUploadLabel} rows={1} /><Field label="这张图片怎么用（可选）" value={uploadDescription} onChange={setUploadDescription} hint="例如：只参考人物，不使用人物手里的其他商品。" /><label className="upload-zone"><input type="file" accept="image/png,image/jpeg,image/webp" aria-label="添加参考图片" onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} /><strong>添加参考图片</strong><small>PNG / JPG / WebP · 每张≤8MB · 最多9张</small></label>
            <div className="assets">{project.assets.map(a => <div className="asset" key={a.id}><img src={`/api/projects/${project.id}/assets/${a.id}`} alt={`${roles[a.role]}参考：${a.label}`} /><div><strong>{a.label}</strong><span>{roles[a.role]}参考</span><AssetRole key={project.id + a.id} asset={a} onSave={role => attempt(async () => { const p = await save(); if (!p) return; setProject(await api(`/api/projects/${p.id}/assets/${a.id}`, 'PATCH', { expectedRevision: p.revision, label: a.label, description: a.description || '', role })); await loadList(); setNotice('图片用途已保存。不相符的旧引用已解除；涉及商品事实时需重新策划，旧稿仍可查看。'); })} /><button className="text-button" onClick={() => void attempt(async () => { const p = await save(); if (!p) return; setProject(await api(`/api/projects/${p.id}/assets/${a.id}`, 'DELETE', { expectedRevision: p.revision })); })}>移除导入副本</button></div></div>)}</div>
            <Field label="人物描述（可选）" rows={5} value={project.brief.character} onChange={v => edit('brief', p => { p.brief.character = v; })} hint="填写人物外观、穿着或出镜方式，例如：只拍双手，不露脸。没有要求可留空。" /><div className="quiet-note">没有图片也能继续，提示词中会明确写出待补图片，不会冒充已绑定参考。</div></aside></div>}
          {!manual && !running && [1, 2, 3].includes(step) && !ready(project, 'scripts') && <section className="quiet-note"><p>{step === 1 ? '这里只需确认必要的真实信息。确认后可继续策划，已有脚本保留。' : '已完成的内容保留，可以接着完成剩余脚本。'}</p><button onClick={() => void startSmart()}>继续策划脚本</button></section>}
          {step === 1 && <SellingPoints project={project} onSelect={ids => edit('sellingPointIds', p => { p.sellingPointIds = ids; })} onSupplement={supplementProduct} onRegenerate={() => void attempt(async () => { const p = await save(); if (p) await launch(p, 'analysis', {}, !manual); })} />}
          {step === 2 && <><section id="direction-overview" tabIndex={-1} className="quiet-note"><h2>选表达方式，不只是换标题</h2><p>剧情用人物冲突和转折带出购买理由；吸睛用与商品相关的反差或悬念；专业带货用痛点、演示和行动引导。每个方向可以独立调整。</p><p>保存只改方向；点“保存并按此方向更新这套脚本”才会更新对应脚本。</p></section>{!project.directions.length ? <Empty text="核对商品理解后，生成适合这款商品的内容方向。" /> : <div className="direction-grid">{project.directions.map((d, i) => <article className={`panel direction ${d.primary ? 'main-direction' : ''}`} key={d.id} id={`direction-${d.id}`} tabIndex={-1}>
            <div className="row"><span className="tag">{d.primary ? '主推方向' : '辅助方向'} · {d.types.join('＋')}</span><label className="check"><input type="checkbox" checked={d.selected} onChange={e => edit('directions', p => { p.directions[i].selected = e.target.checked; if (!e.target.checked) p.directions[i].primary = false; })} />选用</label></div>
            <h2>{d.title}</h2><p className="direction-hook">{d.hook}</p>
            <dl className="direction-facts">{(['audience', 'scenario', 'buyReason'] as const).map((key, n) => <div key={key}><dt>{['给谁看', '什么场景', '购买理由'][n]}</dt><dd>{d[key]}</dd></div>)}</dl>
            <p className="direction-difference">{d.difference}</p>{d.expression && <p>表现方式：{d.expression}</p>}{d.outline && <p>内容安排：{d.outline}</p>}
            <details className="advanced"><summary>调整这个方向</summary><label className="check"><input type="radio" name="primary" checked={d.primary} onChange={() => edit('directions', p => { p.directions.forEach(x => { x.primary = x.id === d.id; }); p.directions[i].selected = true; })} />设为主推</label><Field label="方向名称" rows={1} value={d.title} onChange={v => edit('directions', p => { p.directions[i].title = v; })} />{(['audience', 'scenario', 'buyReason', 'hook', 'difference', 'expression', 'outline'] as const).map((key, n) => <Field key={key} label={['给谁看', '什么场景', '为什么值得买', '前三秒开头', '与其他方向的差异', '表现方式', '内容安排'][n]} value={d[key] || ''} onChange={v => edit('directions', p => { p.directions[i][key] = v; })} />)}<label className="field"><span>前三秒吸引方式</span><select value={d.hookType} onChange={e => edit('directions', p => { p.directions[i].hookType = e.target.value as typeof d.hookType; })}>{['猎奇', '痛点', '情感共鸣', '直观效果', '反常识'].map(t => <option key={t}>{t}</option>)}</select></label><p>内容类型可组合：剧情要有冲突转折，促销要有真实优惠，证据要有资料。UGC、第一视角等写在“表现方式”中。</p><div className="type-options">{templates.map(t => <label className="check" key={t}><input type="checkbox" disabled={!d.types.includes(t) && d.types.length >= 3 || d.types.includes(t) && d.types.length <= 1} checked={d.types.includes(t)} onChange={e => edit('directions', p => { const ds = p.directions[i]; ds.types = e.target.checked ? [...ds.types, t].slice(0, 3) : ds.types.filter(x => x !== t); })} />{t}</label>)}</div><p>{d.suitability}</p><button disabled={!dirty} onClick={() => void attempt(async () => { await save(true); setNotice('方向已保存，已有脚本尚未更新。点击该方向的“保存并按此方向更新这套脚本”即可应用。'); })}>保存方向修改</button><Field label="让 AI 怎么改这个方向" value={rewrite[d.id] || ''} onChange={v => setRewrite(r => ({ ...r, [d.id]: v }))} /><button onClick={() => void revise('directions', d.id)}>让 AI 只改这个方向</button><small>只改本方向的策划，不自动更新脚本。</small></details><button className="primary" disabled={!d.selected || !ready(project, 'directions')} onClick={() => void applyDirection(d.id)}>保存并按此方向更新这套脚本</button>{pendingScripts(project).includes(d.id) && <p className="muted">这套脚本待更新，其他已完成稿件保留。</p>}
          </article>)}</div>}</>}
          {step === 3 && <><p className="muted">检查会列出事实、开头吸引力、购买理由和分镜节奏的问题，不自动改稿。建议不等于必须修改；点击问题下方按钮可定位原文。</p>{project.stale.includes('scripts') && <section className="quiet-note"><h2>部分脚本需要按最新方向更新</h2>{project.directions.filter(d => d.selected && pendingScripts(project).includes(d.id)).map(d => <p key={d.id}>{d.title} <button disabled={!ready(project, 'directions')} onClick={() => void applyDirection(d.id)}>只更新这套脚本</button></p>)}<small>{ready(project, 'directions') ? '逐套更新即可，其他方案不必重写。' : '商品资料或卖点有更新，请先回到方向页面重新策划，再更新脚本。'}</small></section>}<div className="button-row"><button onClick={() => void attempt(async () => { parkDraft(); setManual(true); setStep(2); })}>调整受众、卖点与方向</button><button disabled={!dirty} onClick={() => void attempt(async () => { await save(true); setNotice('脚本修改已保存；下载前需重新检查。'); })}>保存脚本修改</button><button disabled={!project.scripts.length} onClick={() => void attempt(async () => { parkDraft(); const p = savedProject.current; if (p) await launch(p, 'audit', { auditScope: 'scripts' }); })}>检查脚本与分镜</button><button disabled={!project.scripts.length} onClick={() => void download('txt', 'scripts')}>下载脚本与分镜</button></div>{scriptProblems.length > 0 && <section className="quiet-note script-problems" id="script-problems" tabIndex={-1} aria-label="脚本需要调整的位置"><h2>{scriptProblems.some(i => i.severity === 'blocker') ? '这些内容需要修改' : '可以改进的地方（建议）'}</h2>{scriptProblems.map((issue, i) => <div key={i}><p>{issue.severity === 'blocker' ? '需修改：' : '建议：'}{issue.message} {issue.suggestion}</p><button onClick={() => locateScriptIssue(issue)}>查看 {scriptIssueLocation(project, issue).label}</button></div>)}</section>}{project.scriptAudit?.revision === project.revision && !scriptProblems.length && <section className="quiet-note" role="status"><p>当前脚本检查完成，可下载。请核对品牌调性，不代表投放效果保证。</p></section>}<ScriptEditor key={project.id} project={project} planIndex={planIndex} setPlanIndex={setPlanIndex} onToggle={toggleScript} onChange={mutate => edit('scripts', mutate)} onSegmentAction={segmentAction} segmentJob={job?.stage === 'scripts' && job.target ? job : null} onSync={() => void attempt(async () => { const p = await save(); if (!p) return; const scripts = structuredClone(p.scripts); syncScript(scripts[planIndex]); setProject(await api(`/api/projects/${p.id}`, 'PATCH', { expectedRevision: p.revision, section: 'scripts', value: scripts })); setNotice('已按当前分镜同步完整口播，未重写台词。'); })} />{project.scripts[planIndex] && <DraftFeedback key={project.id + project.scripts[planIndex].directionId} project={project} value={rewrite[project.scripts[planIndex].directionId] || ''} onChange={v => setRewrite(r => ({ ...r, [project.scripts[planIndex].directionId]: v }))} onRewrite={() => void revise('scripts', project.scripts[planIndex].directionId)} onSupplement={text => supplementProduct(text, true)} facts={factDraft[project.id] || ''} onFactsChange={text => setFactDraft(drafts => ({ ...drafts, [project.id]: text }))} />}</>}
          {step === 4 && <>{!ready(project, 'prompts') && <section className="quiet-note" role="status"><p>正在查看已生成的提示词。商品资料或脚本后来有变化，这份旧稿仍保留；浏览无需重写全部脚本。需要导出新版本时，请先更新受影响内容并检查。</p></section>}<PromptWorkspace focusedIssue={focusedIssue} onIssueBack={() => { const index = deliveryIssues(project).findIndex(i => i.path === focusedIssue?.path && i.message === focusedIssue?.message); setFocusedIssue(null); setStep(5); setFocusTarget(index >= 0 ? `delivery-issue-${index}` : null); }} onIssueRepair={repairOneIssue} project={project} copyProject={savedProject.current || project} planIndex={planIndex} setPlanIndex={setPlanIndex} dirty={!!dirty} layout={promptLayout} setLayout={setPromptLayout} onEdit={(i, mutate) => segmentEdit(i, mutate)} onSave={() => attempt(async () => { const p = await save(true); setNotice('提示词修改已保存，两种格式同步生效。检查后可导出。'); return p; })} onCopy={text => void copy(text)} onRewrite={(target, text) => void generate('prompts', target, text)} onUpload={upload} onAssetEdit={(asset, label, description) => attempt(async () => { const p = await save(); if (!p) return; const next = await api<Project>(`/api/projects/${p.id}/assets/${asset.id}`, 'PATCH', { expectedRevision: p.revision, label, description }); setProject(next); setNotice('图片说明已保存，已加入整片和分段的参考限定；原分镜不自动重写。检查后可导出。'); return next; })} onShotSettings={input => attempt(async () => { const p = await save(); if (!p) return false; const next = await api<Project>(`/api/projects/${p.id}/prompt-shot-settings`, 'PATCH', { ...input, expectedRevision: p.revision }); setProject(next); setNotice('镜头引用与时间已保存，整片与分段同步更新；台词保留，请重新检查后导出。'); return true; }).then(Boolean)} onCheck={() => void generate('audit')} /></>}
          {step === 5 && <div className="columns"><section className="panel"><DeliveryReview key={`${project.id}/${project.revision}`} project={project} issues={deliveryIssues(project)} onLocate={locatePromptIssue} onRepair={repairOneIssue} dirty={!!dirty} /><div className="button-row"><button onClick={() => void generate('audit')}>重新核对事实与内容</button><button className="primary" disabled={!project.audit?.issues.length || project.audit.revision !== project.revision || !!project.stale.length || !!dirty} onClick={() => void attempt(async () => { const p = await save(); if (p) await launch(p, 'audit', { repair: true }); })}>让 AI 修正并重新检查</button></div><p>只修正选中方案的必要文字，商品资料、时长和未选方案不变；通过检查后才能导出。</p></section><aside className="panel companion export-panel"><h2>带走完整提示词</h2>{exportBlocked && <p role="status" className="quiet-note">{dirty ? '内容有未保存的修改，请先保存，再重新核对。' : !ready(project, 'audit') ? '当前内容尚未完成有效检查，暂不可导出。请先完成待更新的步骤，再点击“重新核对事实与内容”；若检查失败，可重试。' : '请处理上方“必须修正”的问题，再重新检查。可选建议不阻止导出。'}</p>}<label className="field"><span>导出格式</span><select value={promptLayout} onChange={e => setPromptLayout(e.target.value as 'segments' | 'whole')}><option value="segments">分段提示词</option><option value="whole">整片总提示词</option></select></label><p>每个主推与辅助方向独立交付。缺少图片时保留明确的待补说明。</p><label className="check"><input type="checkbox" checked={notes} onChange={e => setNotes(e.target.checked)} />包含意图注释、策略与依据</label><label className="check"><input type="checkbox" checked={generic} onChange={e => setGeneric(e.target.checked)} />通用自然语言版（不使用@标签）</label><button className="primary" disabled={exportBlocked || !project.plans.length} onClick={() => void attempt(async () => { const p = savedProject.current; if (p) await copy(exportText(p, { notes, generic, layout: promptLayout })); })}>复制整套{notes ? '含注释内容' : '提示词'}</button><div className="button-row"><button disabled={exportBlocked || !project.plans.length} onClick={() => void download('md')}>下载 Markdown</button><button disabled={exportBlocked || !project.plans.length} onClick={() => void download('txt')}>下载 TXT</button></div><div className="quiet-note">{promptLayout === 'whole' ? '按全片引用表上传图片并核对实际 @ 标签。整片能否一次生成取决于目标模型支持的时长；超出时使用分段版。' : '按各段引用表上传对应图片并核对实际 @ 标签，每个生成段不超过15秒。'}此插件只产出提示词，不操作视频。</div><details className="advanced"><summary onClick={() => void attempt(async () => setHistory(await api(`/api/projects/${project.id}/history`)))}>本次创作历史与删除</summary>{history.length ? <label className="field"><span>恢复历史副本</span><select defaultValue="" onChange={e => { const revision = Number(e.target.value); if (!confirm(`恢复版本${revision}？当前版本仍保留在历史中。`)) return; void attempt(async () => { const p = await save(); if (p) setProject(await api(`/api/projects/${p.id}/history`, 'POST', { expectedRevision: p.revision, revision })); }); }}><option value="" disabled>选择历史版本</option>{history.map(n => <option key={n} value={n}>版本 {n}</option>)}</select></label> : <p>还没有历史版本。</p>}<button className="danger" onClick={() => void deleteProject(false)}>删除本次创作及导入副本</button></details></aside></div>}
          {step > 1 && step !== 3 && step < 5 && <Field label="想调整什么？（可选）" rows={2} value={instruction} onChange={setInstruction} hint="例如：开头更直接、强调已确认的某个卖点、减少剧情。用于下一次生成或局部重写，不改变商品事实。" />}
        </fieldset>
        <footer className="actionbar"><span>{running ? '正在完成当前步骤，已有成果保留' : step === 3 ? '先确认脚本，下一步才展开提示词' : '完成这一步，再进入下一步'}</span><div>
          {step > 0 && <button disabled={running} onClick={() => changeStep(!manual && step === 3 ? 0 : step - 1)}>上一步</button>}{dirty && <button disabled={running} onClick={() => void attempt(() => save(true))}>保存当前修改</button>}
          {step > 1 && step < 5 && (step === 2 ? project.directions.length > 0 : step === 3 ? project.scripts.length > 0 : project.plans.length > 0) && <button disabled={running} onClick={() => void (step === 2 ? replanAll() : generate(stageOrder[step - 1]))}>{step === 2 ? '重新策划所有方向' : step === 3 ? '重写所有已选脚本' : '重写全部提示词'}</button>}
          {step === 0 && !manual ? <button className="primary" disabled={running || !project.scripts.length && !project.brief.consent} onClick={() => project.scripts.length ? changeStep(3) : void startSmart()}>{project.scripts.length ? '查看已有脚本方案' : legacyImages ? '用新版重新策划' : '为我策划并写脚本'}</button> : !manual && [1, 2].includes(step) ? null : step < 5 && <button className="primary" disabled={running || step === 0 && !hasResult(project, 'analysis') && !project.brief.consent || step > 1 && !canBrowseNext(project, stageOrder[step]) && !ready(project, stageOrder[step - 1])} onClick={() => void continueStage(stageOrder[step])}>{canBrowseNext(project, stageOrder[step]) && !ready(project, stageOrder[step]) ? `查看已有${step === 3 ? '提示词' : step === 4 ? '检查与导出' : '内容'}` : step === 1 && (!project.analysis || project.stale.includes('analysis')) ? '重新提炼卖点' : canBrowseNext(project, stageOrder[step]) ? `继续：${steps[step + 1]}` : ['提炼商品卖点', '生成内容方向', '编写完整脚本', '细化分段提示词', '检查与导出'][step]}</button>}
        </div></footer>
      </main>}
    </div>
  </div>;
}
function Empty({ text }: { text: string }) { return <div className="empty"><p>{text}</p></div>; }
class Boundary extends React.Component<React.PropsWithChildren, { failed: boolean }> { state = { failed: false }; static getDerivedStateFromError() { return { failed: true }; } render() { return this.state.failed ? <main className="welcome"><h1>页面暂时无法显示</h1><p>已保存的商品项目仍在本机。请重新加载页面。</p><button onClick={() => location.reload()}>重新加载</button></main> : this.props.children; } }
createRoot(document.getElementById('root')!).render(<Boundary><Workbench /></Boundary>);
