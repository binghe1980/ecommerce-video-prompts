import { z } from 'zod';
import { scriptPlanSchema, scriptSegmentSchema, shotSchema, stageSchemas } from './schema.ts';
// One authoritative set of spoken lines. The user-facing script remains unchanged.
const spokenShot = shotSchema.omit({ referenceKeys: true }).extend({ speech: shotSchema.shape.speech.describe('观众实际听到的自然带货台词，只写购买需求、消费者好处、必要限定或行动。不要念拍摄指令：拍清楚、完整拍出、固定镜头、定位就是、画面展示等属于visual/action。不要逐镜机械复述放入取出动作。按本镜秒数×4以内预算字符并留停顿；无口播填空字符串。') });
export const scriptOutputSchema = z.object({ plans: z.array(scriptPlanSchema.omit({ script: true }).extend({ durationRationale: scriptPlanSchema.shape.durationRationale.describe('解释为何这些购买理由、演示与停顿需要当前时长。不重复各段秒数做易错的算式，时间轴由程序展示。'), segments: z.array(scriptSegmentSchema.extend({ shots: z.array(spokenShot).min(1).max(10) })).min(1).max(120) })).min(1).max(6) });
export function inflateScripts(value: unknown) {
  const result = scriptOutputSchema.parse(value);
  return stageSchemas.scripts.parse({ plans: result.plans.map(p => ({ ...p, script: p.segments.flatMap(s => s.shots.map(x => x.speech).filter(Boolean)).join('\n') })) });
}
