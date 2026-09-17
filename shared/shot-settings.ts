import { z } from 'zod';
import { type Project, type Segment, planSchema, scriptPlanSchema } from './schema.ts';

export const shotSettingsSchema = z.object({ expectedRevision: z.number().int(), directionId: z.string(), segmentId: z.string(), shots: z.array(z.object({ seconds: z.number().min(0.1).max(15), referenceKeys: z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)).max(9) })).min(1).max(10) }).strict();
export type ShotSettings = z.infer<typeof shotSettingsSchema>;
const round = (n: number) => Math.round(n * 100) / 100;

export function inlineReferenceKeys(shot: Segment['shots'][number]) {
  return [...new Set([shot.visual, shot.action, shot.camera].flatMap(text => [...text.matchAll(/\{\{ref:([^}]+)\}\}/g)].map(m => m[1])))];
}
export function shotReferenceKeys(shot: Segment['shots'][number]) {
  return [...new Set([...(shot.referenceKeys || []), ...inlineReferenceKeys(shot)])];
}
export function initialShotSettings(segment: Segment) {
  return segment.shots.map(s => ({ seconds: round(s.end - s.start), referenceKeys: shotReferenceKeys(s) }));
}
export function shotSettingsDraftKey(projectId: string, directionId: string, segment: Segment) {
  // Other segments' saves must not orphan this draft. Changed timing/identity is a new baseline.
  return `ecommerce-shot-settings:${projectId}:${directionId}:${segment.id}:${JSON.stringify({ duration: segment.duration, shots: segment.shots.map(s => [s.start, s.end, s.speech, shotReferenceKeys(s)]), refs: segment.refs.map(r => [r.key, r.role, r.assetId]) })}`;
}
export function distributeSeconds(shots: ShotSettings['shots'], total: number) {
  if (!Number.isFinite(total) || total > 15 || total < shots.length * 0.1) throw new Error(`本段可设为 ${round(shots.length * 0.1)}–15 秒；更长内容请在脚本里分成连续的生成段。`);
  const sum = shots.reduce((n, s) => n + s.seconds, 0);
  let used = 0;
  return shots.map((s, i) => { const seconds = i === shots.length - 1 ? round(total - used) : round(total * s.seconds / sum); used = round(used + seconds); if (seconds < 0.1) throw new Error('分配后某镜过短，请逐镜设置时间。'); return { ...s, seconds }; });
}

// Only explicit interval cues are timings. Never alter quoted speech or product facts.
function retimeHeadings(text: string, before: Segment['shots'], after: Segment['shots']) {
  const time = (value: number) => {
    const shot = before.findIndex(s => value >= s.start && value <= s.end);
    if (shot < 0) return value;
    const old = before[shot], next = after[shot];
    return round(next.start + (value - old.start) / (old.end - old.start) * (next.end - next.start));
  };
  return text.split(/(“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*")/g).map((part, i) => i % 2 ? part : part.replace(/(^|[\n；;。])([ \t]*(?:本段(?:局部)?\s*)?)(\d+(?:\.\d+)?)\s*[-–—~～至到]\s*(\d+(?:\.\d+)?)\s*(秒|s)\s*([:：，,])/g, (match, prefix, label, a, b, unit, delimiter) => Number(b) <= before.at(-1)!.end && Number(a) <= Number(b) ? `${prefix}${label}${time(Number(a))}–${time(Number(b))}${unit}${delimiter}` : match)).join('');
}
export function applyShotSettings(project: Project, input: ShotSettings) {
  const p = structuredClone(project);
  if (p.stale.some(s => ['analysis', 'directions', 'scripts', 'prompts'].includes(s))) throw new Error('上游内容待更新，请先完成提示词，再调整镜头。');
  if (!p.directions.some(d => d.id === input.directionId && d.selected)) throw new Error('请先选用这套方案。');
  const plan = p.plans.find(s => s.directionId === input.directionId), segment = plan?.segments.find(s => s.id === input.segmentId);
  if (!plan || !segment || segment.shots.length !== input.shots.length) throw new Error('镜头已变化，请重新打开本段设置。');
  const before = structuredClone(segment.shots);
  let end = 0;
  segment.shots.forEach((shot, i) => {
    const settings = input.shots[i];
    if (new Set(settings.referenceKeys).size !== settings.referenceKeys.length || settings.referenceKeys.some(k => !segment.refs.some(r => r.key === k))) throw new Error('镜头引用不存在或重复，请重新选择本段参考。');
    if (inlineReferenceKeys(shot).some(k => !settings.referenceKeys.includes(k))) throw new Error('画面正文已使用的参考不能在这里取消，请先修改对应画面文字。');
    shot.start = round(end); end = round(end + settings.seconds); shot.end = end; shot.referenceKeys = settings.referenceKeys;
  });
  if (end > 15 || end < 0.1) throw new Error('每个生成段最多15秒；可把同一场景分成连续的多段。');
  const timingChanged = before.some((s, i) => s.start !== segment.shots[i].start || s.end !== segment.shots[i].end);
  if (timingChanged) {
    const script = p.scripts.find(s => s.directionId === input.directionId), ss = script?.segments.find(s => s.id === input.segmentId);
    if (!script || !ss || ss.shots.length !== before.length || ss.shots.some((s, i) => s.start !== before[i].start || s.end !== before[i].end || s.speech !== before[i].speech) || script.totalSeconds !== plan.totalSeconds) throw new Error('脚本与提示词的时间或台词不同，请先同步脚本再调时；原稿保留。');
    const total = round(plan.totalSeconds + end - segment.duration);
    if (total > 60 && !p.brief.allowLong) throw new Error('调整后全片超过60秒，请减少其他镜头用时，或先在商品资料明确允许长片。');
    for (const s of [ss, segment]) {
      for (const field of ['objective', 'productPresentation'] as const) s[field] = retimeHeadings(s[field], before, segment.shots);
      s.shots.forEach((shot, i) => { shot.start = segment.shots[i].start; shot.end = segment.shots[i].end; for (const field of ['visual', 'action', 'camera'] as const) shot[field] = retimeHeadings(shot[field], before, segment.shots); });
      s.duration = end;
    }
    for (const key of ['character', 'scene', 'motion', 'dialogue', 'boundaries'] as const) segment.modules[key] = retimeHeadings(segment.modules[key], before, segment.shots);
    segment.continuity = retimeHeadings(segment.continuity, before, segment.shots);
    plan.totalSeconds = script.totalSeconds = total;
    plan.durationRationale = script.durationRationale = `按用户当前镜头时间安排，共${total}秒；台词和商品内容保留，需核对朗读及动作节奏。`;
    p.durationOverrides = { ...p.durationOverrides, [input.directionId]: total };
    scriptPlanSchema.parse(script);
  }
  planSchema.parse(plan);
  p.audit = null; p.scriptAudit = null;
  p.stale = [...new Set([...p.stale, 'audit' as const])];
  return p;
}
