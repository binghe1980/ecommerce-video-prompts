import React, { useEffect, useState } from 'react';
import type { Project, Segment } from '../shared/schema.ts';
import { compileSegment } from '../shared/content.ts';
import { distributeSeconds, initialShotSettings, inlineReferenceKeys, shotSettingsSchema, shotSettingsDraftKey, type ShotSettings } from '../shared/shot-settings.ts';

export function ShotSettingsEditor({ project, directionId, segment, onSave, focusShot, issueContext }: {
  project: Project; directionId: string; segment: Segment; onSave: (input: Omit<ShotSettings, 'expectedRevision'>) => Promise<boolean>;
  focusShot?: number; issueContext?: React.ReactNode;
}) {
  const draftKey = shotSettingsDraftKey(project.id, directionId, segment);
  const initial = initialShotSettings(segment);
  const [shots, setShots] = useState<ShotSettings['shots']>(() => {
    try { const draft = shotSettingsSchema.shape.shots.safeParse(JSON.parse(sessionStorage.getItem(draftKey) || 'null')); return draft.success && draft.data.length === initial.length ? draft.data : initial; } catch { return initial; }
  });
  const [target, setTarget] = useState(String(segment.duration)), [error, setError] = useState('');
  const changed = JSON.stringify(shots) !== JSON.stringify(initial);
  useEffect(() => { try { if (changed) sessionStorage.setItem(draftKey, JSON.stringify(shots)); else sessionStorage.removeItem(draftKey); } catch { /* In-memory editing still works when session storage is unavailable. */ } }, [draftKey, shots, changed]);
  const total = Math.round(shots.reduce((n, s) => n + s.seconds, 0) * 100) / 100;
  const plan = project.plans.find(p => p.directionId === directionId)!;
  const whole = Math.round((plan.totalSeconds - segment.duration + total) * 100) / 100;
  const compiled = compileSegment(segment, project);
  const invalid = !shotSettingsSchema.safeParse({ expectedRevision: project.revision, directionId, segmentId: segment.id, shots }).success || total > 15 || !project.brief.allowLong && whole > 60;
  return <details className="advanced shot-settings"><summary>逐镜对象与时间 · 本段 {segment.duration} 秒</summary>
    <p>满意内容但想换节奏？可把本段改成12秒、15秒，或逐镜分配。不会重写台词、动作或卖点；整片会自动重新合计。每个生成段最多15秒，更长的同一场景请在脚本里分成连续多段。</p>
    <div className="button-row"><label className="field"><span>本段目标秒数</span><input type="number" min={0.1} max={15} step={0.1} value={target} onChange={e => setTarget(e.target.value)} /></label><button onClick={() => { try { setShots(distributeSeconds(shots, Number(target))); setError(''); } catch (e) { setError((e as Error).message); } }}>按当前比例分配</button></div>
    {shots.map((shot, i) => <div className={`shot-setting ${focusShot === i ? 'issue-target' : ''}`} id={`prompt-segment-${directionId}-${segment.id}-shot-settings-${i}`} tabIndex={-1} key={i}>
      {focusShot === i && issueContext}
      <label className="field"><span>第 {i + 1} 镜秒数</span><input aria-label={`第 ${i + 1} 镜秒数`} type="number" min={0.1} max={15} step={0.1} value={Number.isFinite(shot.seconds) ? shot.seconds : ''} onChange={e => { setShots(old => old.map((s, n) => n === i ? { ...s, seconds: e.target.valueAsNumber } : s)); setError(''); }} /></label>
      <p>{segment.shots[i].visual.replace(/\{\{ref:([^}]+)\}\}/g, (_, key) => compiled.references.find(r => r.key === key)?.tag || '参考对象')}</p>
      <span>这一镜出现或参考哪些对象？</span>
      <div className="shot-reference-options">{compiled.references.map(ref => <label className="check" key={ref.key}><input type="checkbox" checked={shot.referenceKeys.includes(ref.key)} disabled={inlineReferenceKeys(segment.shots[i]).includes(ref.key)} onChange={e => setShots(old => old.map((s, n) => n !== i ? s : { ...s, referenceKeys: e.target.checked ? [...s.referenceKeys, ref.key] : s.referenceKeys.filter(k => k !== ref.key) }))} />{ref.tag} · {ref.label}{!ref.asset && '（待补图）'}</label>)}</div>
      {!shot.referenceKeys.length && <small>纯过渡镜头可以不选；出现商品或指定人物时，勾选它真正对应的参考。</small>}
    </div>)}
    <p role="status">调整后：本段 {Number.isFinite(total) ? total : '—'} 秒 · 整片 {Number.isFinite(whole) ? whole : '—'} 秒{changed ? '（待保存）' : ''}</p>
    {invalid && <p role="alert">请填写有效秒数，本段合计不能超过15秒，整片通常不超过60秒。</p>}
    {error && <p role="alert">{error}</p>}
    <div className="button-row"><button className="primary" disabled={!changed || invalid} onClick={async () => { if (await onSave({ directionId, segmentId: segment.id, shots })) { sessionStorage.removeItem(draftKey); setError(''); } else setError('未保存，请按页面提示处理后再试；输入保留。'); }}>保存镜头引用与时间</button><button disabled={!changed} onClick={() => { setShots(initial); setTarget(String(segment.duration)); setError(''); }}>撤销本次设置</button></div>
    <small>直接更新分段、整片和脚本时间，不调用 AI。正文已写明的参考不可在此取消；明确的时间区间会同步，零散停顿描述、动作与口播节奏需重新检查。</small>
  </details>;
}
