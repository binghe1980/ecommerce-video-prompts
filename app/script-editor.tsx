import { readableText } from '../shared/readable-text.ts';
import React, { useEffect, useState } from 'react';
import type { Project, ScriptPlan } from '../shared/schema.ts';

type Props = { segmentJob: { id: string; status: string; message: string; target?: { directionId: string; segmentId: string } } | null; onSegmentAction: (directionId: string, segmentId: string, instruction?: string) => Promise<string>; onSync: () => void; project: Project; planIndex: number; setPlanIndex: (n: number) => void; onToggle: (directionId: string) => Promise<void>; onChange: (fn: (p: Project) => void) => void };
export function ScriptEditor({ project, planIndex, setPlanIndex, onToggle, onChange, onSegmentAction, onSync, segmentJob }: Props) {
  const [requirements, setRequirements] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  useEffect(() => { if (segmentJob?.target && !['queued', 'running'].includes(segmentJob.status)) { const key = segmentJob.target.directionId + '/' + segmentJob.target.segmentId; setFeedback(p => ({ ...p, [key]: segmentJob.message })); } }, [segmentJob?.id, segmentJob?.status]);
  async function act(segmentId: string, rewrite = false) { const key = plan.directionId + '/' + segmentId; const message = await onSegmentAction(plan.directionId, segmentId, rewrite ? requirements[key]?.trim() : undefined); setFeedback(p => ({ ...p, [key]: message })); }
  const [pending, setPending] = useState<Record<string, boolean>>({});
  async function select(directionId: string, checked: boolean) { setPending(p => ({ ...p, [directionId]: checked })); try { await onToggle(directionId); } finally { setPending(p => { const next = { ...p }; delete next[directionId]; return next; }); } }
  const plan = project.scripts[planIndex];
  const direction = project.directions.find(d => d.id === plan?.directionId);
  const update = (fn: (p: ScriptPlan) => void) => onChange(p => fn(p.scripts[planIndex]));
  if (!plan) return <div className="empty">选好方向后，编写完整脚本。六模块提示词将在下一步生成。</div>;
  return <>
    <p className="muted">已勾选 {project.directions.filter(d => d.selected).length} 套 · 只有勾选的方案会生成提示词并进入导出。取消勾选不会删除脚本。</p>
    <div className="script-options" role="tablist" aria-label="脚本方向">{project.scripts.map((p, i) => { const d = project.directions.find(d => d.id === p.directionId); return <div className="script-option" key={p.directionId}><label className="script-selection"><input type="checkbox" aria-label={`选用方案：${d?.title || `方向 ${i + 1}`}`} checked={pending[p.directionId] ?? !!d?.selected} disabled={pending[p.directionId] !== undefined} onChange={e => void select(p.directionId, e.target.checked)} />选用</label><button role="tab" aria-selected={i === planIndex} className={i === planIndex ? 'selected' : ''} onClick={() => setPlanIndex(i)}><small>{d?.primary ? '推荐主推' : '备选方案'} · {p.totalSeconds}秒 · {d?.selected ? '已勾选' : '未勾选'}</small><h3>{d?.title || `方向 ${i + 1}`}</h3><p>{p.segments[0]?.shots[0]?.speech || d?.hook}</p><small>{d?.buyReason}</small></button></div>; })}</div>
    {(direction?.expression || direction?.outline) && <section className="panel" aria-label="这套方案怎样卖货"><h2>这套方案怎样卖货</h2><p><strong>{direction.primary ? '主推方案' : '辅助测试方案'} · {direction.types.join('＋')}</strong></p>{direction.expression && <p>表现方式：{direction.expression}</p>}{direction.outline && <p>内容安排：{direction.outline}</p>}<details><summary>为什么适合这个商品</summary><p>{direction.suitability}</p></details></section>}
    <div className="plan-meta"><strong>{plan.totalSeconds} 秒 · {plan.segments.length} 个生成段</strong><span>{plan.durationRationale}</span></div>
    <section className="panel" id="script-overview" tabIndex={-1}><div className="panel-heading"><h2>完整口播稿</h2><span>先看表达，再看分镜</span></div><label className="field"><textarea aria-label="完整口播稿" rows={5} value={plan.script} readOnly /><small>口播由逐镜台词自动汇总。展开下方“调整本段分镜与意图”修改台词，这里会同步更新。</small></label><p className="muted">{plan.durationRationale}</p>{plan.script.replace(/\s/g, '') !== plan.segments.flatMap(s => s.shots.map(x => x.speech)).join('').replace(/\s/g, '') && <div className="quiet-note"><p>这份旧稿的完整口播与分镜台词不同。可以按当前分镜重新汇总，不改任何逐镜台词；旧版保留在历史中。</p><button onClick={onSync}>按分镜同步完整口播</button></div>}</section>
    {plan.segments.map((s, i) => {
      const key = plan.directionId + '/' + s.id;
      const offset = plan.segments.slice(0, i).reduce((sum, x) => sum + x.duration, 0);
      return <article className="panel segment" key={s.id} id={`script-segment-${plan.directionId}-${s.id}`} tabIndex={-1}>
        <div className="segment-heading"><div><span className="eyebrow">第 {i + 1} 段 · 全片 {offset}–{offset + s.duration} 秒</span><h2>{s.objective}</h2></div><span className="duration-chip">{s.duration} 秒</span></div>
        <p className="product-presentation">商品呈现：{s.productPresentation}</p>
        <div className="shot-list">{s.shots.map((shot, j) => <div className="shot-summary" key={j}><span>{shot.start}–{shot.end} 秒</span><div><p>{shot.visual} {shot.action}</p><small>{shot.camera}</small><blockquote>{shot.speech || '无口播，保留自然环境声。'}</blockquote></div></div>)}</div>
        <aside className="script-intent"><span className="eyebrow">为什么这样写</span><p>{readableText(s.intent.purpose, project)} {readableText(s.intent.rationale, project)}</p><small>针对 {s.intent.audience} · 痛点：{s.intent.pain} · 调性：{s.intent.tone}</small><details><summary>查看本段商品依据</summary>{s.intent.claimIds.map(id => <p key={id}>{project.analysis?.claims.find(c => c.id === id)?.text || `待核实 ${id}`}</p>)}</details></aside>
        <details className="advanced"><summary>调整本段分镜与意图</summary>
          <label className="field small-field"><span>本段秒数</span><input aria-label="本段秒数" type="number" min={0.5} max={15} step={0.5} value={s.duration} onChange={e => update(p => { p.segments[i].duration = Number(e.target.value); p.totalSeconds = p.segments.reduce((sum, x) => sum + x.duration, 0); })} /></label>
          {(['objective', 'productPresentation'] as const).map((key, n) => <label className="field" key={key}><span>{['本段表达任务', '产品怎样出现'][n]}</span><textarea rows={2} value={s[key]} onChange={e => update(p => { p.segments[i][key] = e.target.value; })} /></label>)}
          {s.shots.map((shot, j) => <div className="shot" key={j}><div className="two-fields">{(['start', 'end'] as const).map((key, n) => <label className="field" key={key}><span>{['开始（本段局部秒）', '结束（本段局部秒）'][n]}</span><input type="number" min={0} max={15} step={0.5} value={shot[key]} onChange={e => update(p => { p.segments[i].shots[j][key] = Number(e.target.value); })} /></label>)}</div>{(['visual', 'action', 'camera', 'speech'] as const).map((key, n) => <label className="field" key={key}><span>{['画面', '动作', '机位 / 运镜', '台词'][n]}</span><textarea aria-label={['画面', '动作', '机位 / 运镜', '台词'][n]} rows={2} value={shot[key]} onChange={e => update(p => { p.segments[i].shots[j][key] = e.target.value; if (key === 'speech') p.script = p.segments.flatMap(x => x.shots.map(t => t.speech).filter(Boolean)).join('\n'); })} /></label>)}{s.shots.length > 1 && <button onClick={() => update(p => { p.segments[i].shots.splice(j, 1); p.script = p.segments.flatMap(x => x.shots.map(t => t.speech).filter(Boolean)).join('\n'); })}>移除此分镜</button>}</div>)}
          <button onClick={() => update(p => { const last = p.segments[i].shots.at(-1)!; if (last.end - last.start < 1 || p.segments[i].shots.length >= 10) return; const split = (last.start + last.end) / 2; const next = { ...last, start: split, speech: '' }; last.end = split; p.segments[i].shots.push(next); })}>把最后一镜拆成两镜</button>
          {(['audience', 'pain', 'purpose', 'rationale', 'tone'] as const).map((key, n) => <label className="field" key={key}><span>{['针对谁', '要解决的痛点', '表达目的', '为什么这样安排', '调性判断点'][n]}</span><textarea aria-label={['针对谁', '要解决的痛点', '表达目的', '为什么这样安排', '调性判断点'][n]} rows={2} value={readableText(s.intent[key], project)} onChange={e => update(p => { p.segments[i].intent[key] = e.target.value; })} /></label>)}
          <div className="button-row"><button onClick={() => void act(s.id)}>保存本段修改</button></div>
          <small>保存你手动修改的本段内容，同时同步完整口播；不自动调用 AI。</small>
        </details>
        <div className="segment-rewrite">
          <label className="field"><span>让 AI 怎么调整这一段</span><textarea aria-label="让 AI 怎么调整这一段" maxLength={3000} rows={2} value={requirements[key] || ''} placeholder="例如：保留卖点，把这一段改成更自然的口语，并调整对应画面。" onChange={e => setRequirements(p => ({ ...p, [key]: e.target.value }))} /></label>
          <button disabled={!requirements[key]?.trim()} onClick={() => void act(s.id, true)}>让 AI 只调整本段</button>
          <p className="muted">先保存本段手动修改，再按要求调整本段台词、画面和意图。保持当前 {s.duration} 秒，其他段落不变；完整口播自动同步。修改后需重新细化提示词。</p>
          {feedback[key] && <p role="status">{feedback[key]}</p>}
        </div>
      </article>;
    })}
    <div className="button-row"><button onClick={() => update(p => { const last = p.segments.at(-1); if (!last || p.segments.length >= 120) return; p.segments.push({ ...structuredClone(last), id: crypto.randomUUID(), objective: '新增段落：请填写表达任务' }); p.totalSeconds += last.duration; p.script = p.segments.flatMap(x => x.shots.map(t => t.speech).filter(Boolean)).join('\n'); })}>添加一个生成段</button>{plan.segments.length > 1 && <button onClick={() => update(p => { p.totalSeconds -= p.segments.pop()!.duration; p.script = p.segments.flatMap(x => x.shots.map(t => t.speech).filter(Boolean)).join('\n'); })}>移除最后一段</button>}</div>
  </>;
}
