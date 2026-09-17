import React, { useState } from 'react';
import { Copy, NotePencil } from '@phosphor-icons/react';
import { compileSegment, compileWhole, editReferenceText, copyBlockers } from '../shared/content.ts';
import { type Project, type Segment, type Asset, type Issue } from '../shared/schema.ts';
import { detailedIssueLocation } from '../shared/repair.ts';
import { IssueContext } from './delivery-review.tsx';
import { readableText } from '../shared/readable-text.ts';
import { ShotSettingsEditor } from './shot-settings.tsx';
import { shotSettingsDraftKey, type ShotSettings } from '../shared/shot-settings.ts';

type Binding = { directionId: string; segmentId: string; key: string };
type Compiled = ReturnType<typeof compileSegment>;
const roles = { product: '商品', person: '人物', scene: '场景', other: '其他' };
const displaySeconds = (value: number) => Number(value.toFixed(2));
const fields = { character: '谁出镜、怎么出镜', product: '商品要保留哪些真实细节', scene: '在哪里拍、从哪里看', motion: '镜头和动作怎么安排', dialogue: '台词怎样配合动作', boundaries: '哪些内容不能出现' } as const;

function Picture({ project, refInfo, children }: { project: Project; refInfo: Compiled['references'][number]; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const asset = project.assets.find(a => a.id === refInfo.assetId && a.role === refInfo.role);
  if (!asset) return <span className="missing-reference">{children || refInfo.tag}（待补）</span>;
  const src = `/api/projects/${project.id}/assets/${asset.id}`;
  return <span className="reference-picture"><button type="button" className="reference-trigger" onClick={() => setOpen(true)} aria-label={`预览图片：${asset.label}`}>{children || <><img src={src} alt="" />{refInfo.tag} · {asset.label}</>}<span className="reference-hover"><img src={src} alt={asset.label} /><span>{roles[asset.role]} · {asset.description || refInfo.scope}</span></span></button>{open && <dialog open className="image-dialog" aria-label={`图片预览：${asset.label}`} onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}><button autoFocus onClick={() => setOpen(false)}>关闭图片预览</button><img src={src} alt={asset.label} /><p>{asset.label} · {roles[asset.role]}</p><p>{asset.description || refInfo.scope}</p></dialog>}</span>;
}

function PromptText({ compiled, project }: { compiled: Compiled | ReturnType<typeof compileWhole>; project: Project }) {
  const tokens = compiled.references.filter(r => r.asset).flatMap(refInfo => [{ token: `${refInfo.tag} ← ${refInfo.asset}`, refInfo }, { token: refInfo.tag, refInfo }]).sort((a, b) => b.token.length - a.token.length);
  const parts: React.ReactNode[] = []; let remaining = compiled.prompt;
  while (remaining) {
    const found = tokens.map(t => ({ ...t, pos: remaining.indexOf(t.token) })).filter(t => t.pos >= 0).sort((a, b) => a.pos - b.pos || b.token.length - a.token.length)[0];
    if (!found) { parts.push(remaining); break; }
    parts.push(remaining.slice(0, found.pos), <Picture key={parts.length} project={project} refInfo={found.refInfo}>{found.token}</Picture>);
    remaining = remaining.slice(found.pos + found.token.length);
  }
  return <pre className="prompt-output">{parts}</pre>;
}

type Props = {
  focusedIssue?: Issue | null; onIssueBack: () => void; onIssueRepair: (issue: Issue) => void;
  project: Project; copyProject?: Project; planIndex: number; setPlanIndex: (index: number) => void; dirty: boolean;
  layout: 'segments' | 'whole'; setLayout: (layout: 'segments' | 'whole') => void;
  onEdit: (index: number, mutate: (segment: Segment) => void) => void;
  onSave: () => Promise<unknown>; onCopy: (text: string) => void;
  onRewrite: (target: Binding, instruction: string) => void;
  onUpload: (file: File, role: Asset['role'], label: string, description: string, binding: Binding) => Promise<unknown>;
  onAssetEdit: (asset: Asset, label: string, description: string) => Promise<unknown>;
  onCheck: () => void;
  onShotSettings: (input: Omit<ShotSettings, 'expectedRevision'>) => Promise<boolean>;
};
export function PromptWorkspace({ project, copyProject = project, planIndex, setPlanIndex, dirty, layout, setLayout, onEdit, onSave, onCopy, onRewrite, onUpload, onAssetEdit, onCheck, onShotSettings, focusedIssue, onIssueBack, onIssueRepair }: Props) {
  const [instructions, setInstructions] = useState<Record<string, string>>({});
  const [uploadInfo, setUploadInfo] = useState<Record<string, { label: string; description: string }>>({});
  const [saved, setSaved] = useState(false);
  const [parts, setParts] = useState<Record<string, { id: string; focus: Issue | null | undefined }>>({});
  const plan = project.plans[planIndex];
  if (!plan) return <p>先选好脚本，再细化提示词。</p>;
  const whole = compileWhole(plan, project);
  const selected = project.directions.some(d => d.id === plan.directionId && d.selected);
  const copyPlan = copyProject.plans.find(p => p.directionId === plan.directionId);
  const copyWhole = copyPlan ? compileWhole(copyPlan, copyProject) : null;
  const blocked = !copyPlan || !copyProject.directions.some(d => d.id === plan.directionId && d.selected) || copyBlockers(copyProject).length > 0;
  const save = async () => { const result = await onSave(); if (result) setSaved(true); };
  const edit = (i: number, mutate: (s: Segment) => void) => { setSaved(false); onEdit(i, mutate); };
  const focus = focusedIssue ? detailedIssueLocation(project, focusedIssue) : null;
  const partKey = `${project.id}/${plan.directionId}`;
  const choice = parts[partKey];
  const requestedPart = focus?.directionId === plan.directionId && focus.segmentId && choice?.focus !== focusedIssue ? focus.segmentId : choice?.id;
  const activePart = plan.segments.some(s => s.id === requestedPart) ? requestedPart : plan.segments[0]?.id;
  const choosePart = (id: string) => setParts(p => ({ ...p, [partKey]: { id, focus: focusedIssue } }));
  const context = focusedIssue ? <IssueContext project={project} issue={focusedIssue} onBack={onIssueBack} onRepair={onIssueRepair} dirty={dirty} /> : null;
  const missing = project.directions.filter(d => d.selected && !project.plans.some(p => p.directionId === d.id));
  return <>
    <section className="video-picker" aria-label="独立视频方案"><h2>已生成 {project.plans.length} 条视频的提示词</h2><p>每项是一条独立视频，点击切换查看，不会重新生成。</p>
    <div className="plan-tabs video-tabs" role="tablist" aria-label="内容方向">{project.plans.map((p, i) => { const title = project.directions.find(d => d.id === p.directionId)?.title || `方案${i + 1}`; return <button role="tab" aria-label={title} aria-selected={i === planIndex} key={p.directionId} onClick={() => setPlanIndex(i)}><span>视频 {i + 1}{i === planIndex ? ' · 正在查看' : ''}</span><strong>{title}</strong><small>{p.totalSeconds}秒 · {p.segments.length}部分 · {project.directions.some(d => d.id === p.directionId && d.selected) ? '已选用' : '未选用，不导出'}</small></button>; })}</div>
    {!!missing.length && <p role="status">尚未生成提示词：{missing.map(d => d.title).join('、')}。请回脚本页确认选用状态后继续细化；其他已生成的视频仍在上面。</p>}</section>
    <div id="prompt-overview" tabIndex={-1} className="prompt-delivery"><div className="prompt-title-row"><h2>{project.directions.find(d => d.id === plan.directionId)?.title || `视频 ${planIndex + 1}`}</h2><div className="format-switch" role="group" aria-label="提示词格式"><button aria-pressed={layout === 'whole'} onClick={() => setLayout('whole')}>整片总提示词</button><button aria-pressed={layout === 'segments'} onClick={() => setLayout('segments')}>分段提示词</button></div></div><div className="prompt-toolbar"><p>{dirty ? '有修改未保存。保存后直接更新两种提示词，不需要让 AI 重写。' : saved ? '修改已保存并已生效；检查后即可复制或导出。' : '切换格式和分段不会重新生成；修改后请保存并检查。'}</p><div className="button-row"><button disabled={!dirty} onClick={() => void save()}>保存提示词修改</button><button className="primary" onClick={onCheck}>检查并准备导出</button></div></div></div>
    {focus?.directionId === plan.directionId && !focus.segmentId && context}
    {!selected ? <p className="quiet-note">这套方案未勾选，不会复制或导出。若要使用，请回脚本方案勾选，再重新检查。</p> : blocked && <p className="quiet-note">当前是待检查或待修正稿。先检查并处理问题，再复制或下载；缺图可保留占位。</p>}
    <div className="plan-meta"><strong>正在查看视频 {planIndex + 1} · 整条视频 {plan.totalSeconds} 秒 · 分 {plan.segments.length} 部分</strong><details><summary>时间安排说明</summary><p>{readableText(plan.durationRationale, project)}</p><p>各部分按顺序组成同一条视频；区间表示在整条视频中的位置。</p></details></div>
    {layout === 'segments' && <div className="segment-switch" role="group" aria-label="按全片秒数切换分段">{plan.segments.map((s, i) => { const start = displaySeconds(plan.segments.slice(0, i).reduce((sum, item) => sum + item.duration, 0)), end = displaySeconds(start + s.duration); return <button type="button" key={s.id} aria-pressed={s.id === activePart} aria-controls={`prompt-segment-${plan.directionId}-${s.id}`} aria-label={`第${i + 1}部分，${start}–${end}秒`} onClick={() => choosePart(s.id)}>{start}–{end}<span>秒</span></button>; })}</div>}
    {layout === 'whole' && <section className="panel"><h2>整片总提示词 · {plan.totalSeconds} 秒</h2><p>全片统一图片编号，逐镜按全片时间排列。是否能一次生成整片，请以目标模型支持的时长为准；不支持时使用分段版。</p><div className="reference-strip">{whole.references.map((r, i) => <Picture key={i} project={project} refInfo={r} />)}</div><PromptText project={project} compiled={whole} /><div className="button-row"><button disabled={blocked} onClick={() => onCopy(copyWhole!.prompt)}>复制整片提示词</button><button disabled={blocked} onClick={() => onCopy(copyWhole!.note + '\n\n' + copyWhole!.prompt)}>复制整片含注释内容</button></div><p>要修改内容或补图，请切换“分段提示词”；保存后整片版会同步更新。</p></section>}
    {plan.segments.map((segment, i) => {
      const savedSegment = copyPlan?.segments.find(s => s.id === segment.id);
      const copied = savedSegment ? compileSegment(savedSegment, copyProject) : null;
      const compiled = compileSegment(segment, project), offset = displaySeconds(plan.segments.slice(0, i).reduce((sum, s) => sum + s.duration, 0));
      const key = `${plan.directionId}/${segment.id}`;
      const prefix = `prompt-segment-${plan.directionId}-${segment.id}`;
      const focused = focus?.directionId === plan.directionId && focus?.segmentId === segment.id;
      const fieldProps = (field: string) => ({ id: `${prefix}-field-${field}`, tabIndex: -1, className: `field ${focused && focus.elementId === `${prefix}-field-${field}` ? 'issue-target' : ''}` });
      const fieldContext = (field: string) => focused && focus.elementId === `${prefix}-field-${field}` ? context : null;
      return <article hidden={layout !== 'segments' || segment.id !== activePart} className="panel segment prompt-part" id={prefix} tabIndex={-1} key={key}><div className="segment-heading"><h2>本视频第 {i + 1} 部分 / 共 {plan.segments.length} 部分 · 全片 {offset}–{displaySeconds(offset + segment.duration)} 秒</h2><span>本部分 {segment.duration} 秒</span></div>
        {focused && focus.elementId === prefix && context}
        <ShotSettingsEditor key={shotSettingsDraftKey(project.id, plan.directionId, segment)} project={project} directionId={plan.directionId} segment={segment} onSave={onShotSettings} focusShot={focused && focus.referenceReminder ? focus.shotIndex : undefined} issueContext={context} />
        <div className="reference-strip">{compiled.references.map((r, n) => <Picture key={n} project={project} refInfo={r} />)}</div>
        <PromptText project={project} compiled={compiled} />
        <div className="button-row prompt-copy">{dirty && <small>复制的是已保存版本，不包含当前草稿。</small>}<button disabled={blocked || !copied} onClick={() => onCopy(copied!.prompt)}><Copy aria-hidden size={18} />复制本段提示词</button><button disabled={blocked || !copied} onClick={() => onCopy(copied!.note + '\n\n' + copied!.prompt)}><NotePencil aria-hidden size={18} />复制含注释全文</button></div>
        <details className="advanced"><summary>调整本段要求</summary><p>直接修改下面的文字，再点“保存本段修改”即可生效。参考代称由系统处理，不必填写代码。改秒数用上方“逐镜对象与时间”；改台词或增加连续段落请回脚本页。</p>
          {Object.entries(fields).map(([field, label]) => <div {...fieldProps(`modules.${field}`)} key={field}>{fieldContext(`modules.${field}`)}<label><span>{label}</span><textarea aria-label={label} rows={4} value={editReferenceText(segment, readableText(segment.modules[field as keyof typeof fields], project))} onChange={e => edit(i, s => { s.modules[field as keyof typeof fields] = editReferenceText(s, e.target.value, true); })} /></label></div>)}
          <div {...fieldProps('continuity')}>{fieldContext('continuity')}<label><span>前后段怎么衔接</span><textarea aria-label="前后段怎么衔接" value={editReferenceText(segment, readableText(segment.continuity, project))} onChange={e => edit(i, s => { s.continuity = editReferenceText(s, e.target.value, true); })} /></label></div>
          <button disabled={!dirty} onClick={() => void save()}>保存本段修改</button><small>也会一起保存当前其他未保存的提示词修改；不触发重新生成。</small>
        </details>
        <details className="advanced"><summary>逐镜画面与动作</summary>{segment.shots.map((shot, n) => <section key={n}><h3>第{n + 1}镜 · 本部分{shot.start}–{shot.end}秒</h3>{(['visual', 'action', 'camera', 'speech'] as const).map(field => <div {...fieldProps(`${field}-${n}`)} key={field}>{fieldContext(`${field}-${n}`)}<label><span>{{visual:'画面',action:'动作',camera:'机位与运镜',speech:'台词（修改请回脚本页，或用上方局部修正）'}[field]}</span><textarea aria-label={`第${n + 1}镜${field}`} readOnly={field === 'speech'} value={editReferenceText(segment, readableText(shot[field], project))} onChange={e => edit(i, s => { if (field !== 'speech') s.shots[n][field] = editReferenceText(s, e.target.value, true); })} /></label></div>)}</section>)}<button disabled={!dirty} onClick={() => void save()}>保存逐镜文字修改</button></details>
        <details className="advanced"><summary>参考图片 · 选择、预览或补充</summary><p>商品图只约束商品，人物图只约束出镜人物，场景图只约束环境。上传的新图仅作为创作参考，不自动增加商品事实。</p>
          {segment.refs.map((ref, n) => {
            const uploadKey = `${key}/${ref.key}`, info = uploadInfo[uploadKey] || { label: '', description: '' }, asset = project.assets.find(a => a.id === ref.assetId);
            const binding = { directionId: plan.directionId, segmentId: segment.id, key: ref.key };
            return <section className="reference-binding" key={ref.key}><h3>{editReferenceText(segment, `{{ref:${ref.key}}}`)} · {ref.label}</h3><label className="field"><span>这张图只参考什么</span><textarea value={readableText(ref.scope, project)} onChange={e => edit(i, s => { s.refs[n].scope = e.target.value; })} /></label>
              <label className="field"><span>选择已有{roles[ref.role]}图</span><select value={ref.assetId || ''} onChange={e => edit(i, s => { s.refs[n].assetId = e.target.value || null; })}><option value="">尚未绑定图片</option>{project.assets.filter(a => a.role === ref.role).map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
              <label className="field"><span>补图名称（可选）</span><input maxLength={120} value={info.label} onChange={e => setUploadInfo(v => ({ ...v, [uploadKey]: { ...info, label: e.target.value } }))} /></label>
              <label className="field"><span>补图说明（可选）</span><textarea maxLength={2000} value={info.description} placeholder="例如：只参考这个人物，不使用她手里的其他商品。" onChange={e => setUploadInfo(v => ({ ...v, [uploadKey]: { ...info, description: e.target.value } }))} /></label>
              {dirty && <p className="muted">图片选择或提示词尚未保存。请先点击下方“保存图片选择”，再上传并绑定图片。</p>}<label className="upload-button">上传并绑定{roles[ref.role]}图<input aria-label={`上传第${i + 1}段${roles[ref.role]}图`} type="file" accept="image/png,image/jpeg,image/webp" onChange={e => { const file = e.target.files?.[0]; if (file) void onUpload(file, ref.role, info.label || file.name, info.description, binding); e.target.value = ''; }} /></label>
              {asset && <details><summary>修改这张图片的名称与说明</summary><form key={asset.id + asset.label + asset.description} onSubmit={e => { e.preventDefault(); const data = new FormData(e.currentTarget); void onAssetEdit(asset, String(data.get('label')), String(data.get('description'))); }}><label className="field"><span>图片名称</span><input name="label" required maxLength={120} defaultValue={asset.label} /></label><label className="field"><span>图片说明</span><textarea aria-label="图片说明" name="description" maxLength={2000} defaultValue={asset.description || ''} /></label><button>保存图片说明</button></form></details>}
              {ref.role !== 'product' && <button onClick={() => edit(i, s => { const token = `{{ref:${ref.key}}}`, replacement = `本段描述的${roles[ref.role]}`; for (const f of Object.keys(s.modules) as (keyof typeof fields)[]) s.modules[f] = s.modules[f].split(token).join(replacement); s.objective = s.objective.split(token).join(replacement); s.productPresentation = s.productPresentation.split(token).join(replacement); s.continuity = s.continuity.split(token).join(replacement); s.shots.forEach(shot => { if (shot.referenceKeys) shot.referenceKeys = shot.referenceKeys.filter(k => k !== ref.key); for (const f of ['visual', 'action', 'camera'] as const) shot[f] = shot[f].split(token).join(replacement); }); for (const f of ['audience', 'pain', 'purpose', 'rationale', 'tone'] as const) s.intent[f] = s.intent[f].split(token).join(replacement); s.refs.splice(n, 1); })}>不用这张参考，按文字描述</button>}
            </section>;
          })}
          <div className="button-row">{(['person', 'scene'] as const).map(role => <button disabled={segment.refs.length >= 9} key={role} onClick={() => edit(i, s => { const refKey = `${role}_${crypto.randomUUID()}`; s.refs.push({ key: refKey, role, assetId: null, label: roles[role], scope: `只参考${roles[role]}，不替换主商品。` }); const f = role === 'person' ? 'character' : 'scene'; s.modules[f] += ` 如需参考${roles[role]}，使用{{ref:${refKey}}}，不改变本段台词或既定出镜动作。`; })}>增加{roles[role]}参考</button>)}<button disabled={!dirty} onClick={() => void save()}>保存图片选择</button></div>
        </details>
        <details className="advanced"><summary>让 AI 帮我调整这一段</summary><label className="field"><span>希望怎么改</span><textarea value={instructions[key] || ''} onChange={e => setInstructions(v => ({ ...v, [key]: e.target.value }))} placeholder="例如：使用我绑定的人物参考，保持现有台词和时间，把画面改得更生活化。" /></label><button disabled={!instructions[key]?.trim()} onClick={() => onRewrite({ directionId: plan.directionId, segmentId: segment.id, key: '' }, instructions[key])}>按要求调整本段</button><small>只调整本段，其他段落保留；修改会先保存。</small></details>
        <details className="script-intent prompt-intent"><summary>为什么这样写</summary><p style={{ whiteSpace: 'pre-wrap' }}>{compiled.note}</p></details>
      </article>;
    })}
  </>;
}

export function PromptPreview({ project, plans }: { project: Project; plans: Project['plans'] }) {
  return <section className="panel"><h2>先看看已完成的提示词</h2><p>其余方案仍在生成；以下只读预览，整批保存并检查后可导出。</p>{plans.map(plan => <details key={plan.directionId}><summary>{project.directions.find(d => d.id === plan.directionId)?.title || plan.directionId}</summary><PromptText project={project} compiled={compileWhole(plan, project)} /></details>)}</section>;
}
