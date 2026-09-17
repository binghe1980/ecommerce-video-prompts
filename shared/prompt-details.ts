import { z } from 'zod';
import { segmentSchema, planSchema, type Project } from './schema.ts';

// AI only adds detail. Speech, duration and segment/shot order remain authoritative.
const detail = segmentSchema.omit({ duration: true, shots: true }).extend({ shots: z.array(segmentSchema.shape.shots.element.pick({ visual: true, action: true, camera: true }).extend({ referenceKeys: segmentSchema.shape.shots.element.shape.referenceKeys.unwrap().default([]).describe('本镜实际出现或控制环境的参考角色key，从本段refs选择。角色出场/换主体时准确标注，不把全段所有参考机械套给每镜；没有对应参考可空。') })).min(1).max(10) });
export const promptDetailsSchema = z.object({ plans: z.array(z.object({ directionId: planSchema.shape.directionId, segments: z.array(detail).min(1).max(120) })).min(1).max(6) });
export function inflatePromptDetails(value: unknown, project: Project, target?: { directionId: string; segmentId: string } | null) {
  const details = promptDetailsSchema.parse(value);
  const originals = target ? project.plans.filter(p => p.directionId === target.directionId) : project.scripts.filter(p => project.directions.some(d => d.selected && d.id === p.directionId));
  if (details.plans.length !== originals.length) throw new Error('细化结果缺少方案，旧稿保留。');
  return { plans: originals.map((original, index) => {
    const result = details.plans[index], expected = original.segments.filter(s => !target || s.id === target.segmentId);
    if (!expected.length || result.directionId !== original.directionId || result.segments.length !== expected.length || result.segments.some((s, i) => s.id !== expected[i].id || s.shots.length !== expected[i].shots.length)) throw new Error('细化段落或镜头数量不匹配，旧稿保留。');
    return planSchema.parse({ ...original, segments: original.segments.map(s => {
      const d = result.segments.find(x => x.id === s.id);
      return d ? { ...s, ...d, shots: s.shots.map((shot, i) => ({ ...shot, ...d.shots[i] })) } : s;
    }) });
  }) };
}
