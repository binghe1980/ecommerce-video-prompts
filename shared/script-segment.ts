import { z } from 'zod';
import { scriptSegmentSchema, type Project, type ScriptPlan } from './schema.ts';

export const scriptSegmentOutputSchema = z.object({ directionId: z.string(), segment: scriptSegmentSchema }).strict();
export function syncScript(plan: ScriptPlan) {
  plan.script = plan.segments.flatMap(s => s.shots.map(x => x.speech).filter(Boolean)).join('\n');
  plan.totalSeconds = plan.segments.reduce((sum, s) => sum + s.duration, 0);
}
export function replaceScriptSegment(project: Project, directionId: string, segment: unknown, fixedDuration = false) {
  const value = scriptSegmentSchema.parse(segment);
  const plan = project.scripts.find(p => p.directionId === directionId);
  const index = plan?.segments.findIndex(s => s.id === value.id) ?? -1;
  if (!plan || index < 0 || plan.segments.filter(s => s.id === value.id).length !== 1) throw new Error('指定的脚本段落不存在或不唯一，原稿保留。');
  if (fixedDuration && value.duration !== plan.segments[index].duration) throw new Error('AI改变了本段时长，原稿保留；请先手动调整本段秒数。');
  if (fixedDuration) {
    let time = 0;
    for (const shot of value.shots) { if (Math.abs(shot.start - time) > 0.01 || shot.end <= shot.start) throw new Error('AI返回的镜头时间不连续，原稿保留，请重试。'); time = shot.end; }
    if (Math.abs(time - value.duration) > 0.01) throw new Error('AI返回的镜头时间与段长不一致，原稿保留。');
  }
  plan.segments[index] = value;
  syncScript(plan);
  if (project.durationOverrides?.[directionId] !== undefined) project.durationOverrides[directionId] = plan.totalSeconds;
  return plan;
}
