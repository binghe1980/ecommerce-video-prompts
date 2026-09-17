import { z } from 'zod';
import { directionsSchema, planSchema, type Project, type Issue } from './schema.ts';
import { syncScript } from './script-segment.ts';

const directionFields = ['title', 'audience', 'scenario', 'buyReason', 'hook', 'suitability', 'expression', 'difference'] as const;
const segmentFields = ['objective', 'productPresentation', 'continuity'] as const;
const fields = [...directionFields.map(f => `direction.${f}` as const), ...segmentFields, 'visual', 'action', 'camera', 'speech', 'modules.character', 'modules.product', 'modules.scene', 'modules.motion', 'modules.dialogue', 'modules.boundaries', 'intent.audience', 'intent.pain', 'intent.purpose', 'intent.rationale', 'intent.tone', 'ref.scope'] as const;
export const repairSchema = z.object({ changes: z.array(z.object({ directionId: z.string(), segmentId: z.string().nullable(), shotIndex: z.number().int().nonnegative().nullable(), refKey: z.string().nullable(), field: z.enum(fields), text: z.string().max(12000) }).strict()).min(1).max(100) }).strict();

// Only text on selected deliverables may change. Facts, identities and timings
// are immutable; the candidate is independently audited before atomic commit.
export function applyRepairs(project: Project, input: unknown, scope?: { directionId: string; segmentId: string }) {
  const { changes } = repairSchema.parse(input), next = structuredClone(project);
  const touched = new Set<string>(), keys = new Set<string>();
  for (const c of changes) {
    if (scope && (c.directionId !== scope.directionId || c.segmentId !== scope.segmentId || c.field.startsWith('direction.'))) throw new Error('AI修正超出了本部分，原稿保留。');
    const d = next.directions.find(d => d.id === c.directionId && d.selected);
    const plan = next.plans.find(p => p.directionId === c.directionId);
    if (!d || !plan) throw new Error('修正目标不属于当前选中方案，原稿保留。');
    const key = JSON.stringify([c.directionId, c.segmentId, c.shotIndex, c.refKey, c.field]);
    if (keys.has(key)) throw new Error('修正字段重复，原稿保留。'); keys.add(key);
    if (c.field.startsWith('direction.')) {
      if (c.segmentId !== null || c.shotIndex !== null || c.refKey !== null) throw new Error('方向修正位置不明确。');
      (d as unknown as Record<string, string>)[c.field.slice(10)] = c.text;
    } else {
      const segment = plan.segments.find(s => s.id === c.segmentId);
      if (!segment) throw new Error('修正段落不存在，原稿保留。');
      if (['visual', 'action', 'camera', 'speech'].includes(c.field)) {
        if (c.shotIndex === null || c.refKey !== null || !segment.shots[c.shotIndex]) throw new Error('修正镜头不存在。');
        (segment.shots[c.shotIndex] as unknown as Record<string, string>)[c.field] = c.text;
      } else if (c.field === 'ref.scope') {
        const ref = segment.refs.find(r => r.key === c.refKey);
        if (!ref || c.shotIndex !== null) throw new Error('修正图片引用不存在。');
        ref.scope = c.text;
      } else {
        if (c.shotIndex !== null || c.refKey !== null) throw new Error('段落修正位置不明确。');
        if (c.field.startsWith('modules.')) (segment.modules as Record<string, string>)[c.field.slice(8)] = c.text;
        else if (c.field.startsWith('intent.')) (segment.intent as unknown as Record<string, string>)[c.field.slice(7)] = c.text;
        else (segment as unknown as Record<string, string>)[c.field] = c.text;
      }
    }
    touched.add(d.id);
  }
  for (const id of touched) {
    const plan = next.plans.find(p => p.directionId === id)!;
    const script = next.scripts.find(p => p.directionId === id);
    // Copy only patched common fields, not the richer prompt draft over the script.
    for (const c of changes.filter(c => c.directionId === id && c.segmentId)) {
      const segment = script?.segments.find(s => s.id === c.segmentId);
      if (!segment) continue;
      if (['visual', 'action', 'camera', 'speech'].includes(c.field)) {
        const shot = segment.shots[c.shotIndex!];
        if (!shot) throw new Error('脚本镜头与提示词不匹配，原稿保留。');
        (shot as unknown as Record<string, string>)[c.field] = c.text;
      } else if (c.field.startsWith('intent.')) (segment.intent as unknown as Record<string, string>)[c.field.slice(7)] = c.text;
      else if (['objective', 'productPresentation'].includes(c.field)) (segment as unknown as Record<string, string>)[c.field] = c.text;
    }
    syncScript(plan);
    if (script) syncScript(script);
    syncPlanSummary(next, id, plan);
    if (script) script.durationRationale = plan.durationRationale;
    planSchema.parse(plan);
  }
  directionsSchema.parse(next.directions);
  return next;
}

export function syncPlanSummary(project: Project, id: string, plan = project.scripts.find(p => p.directionId === id)) {
  if (!plan) return;
  const direction = project.directions.find(d => d.id === id);
  if (direction) direction.outline = plan.segments.map((s, i) => `第${i + 1}段：${s.objective}`).join('；');
  plan.durationRationale = `共${plan.totalSeconds}秒，按当前${plan.segments.length}段的口播、动作和停顿分配；各段以当前分镜时间为准。`;
}

export function stableIssue(issue: Issue, project: Project): Issue {
  let path = issue.path.replace(/(?:plans|scripts)\[(?:directionId|id)=([\w-]+)\]/g, 'plan:$1').replace(/directions\[id=([\w-]+)\]/g, 'direction:$1').replace(/segments\[id=([\w-]+)\]/g, 'segment:$1');
  path = path.replace(/(plans|scripts)\[(\d+)\](?:\.segments\[(\d+)\])?/g, (raw, kind, p, s) => {
    const plan = (kind === 'scripts' ? project.scripts : project.plans)[Number(p)];
    return plan ? `plan:${plan.directionId}${s === undefined ? '' : `/segment:${plan.segments[Number(s)]?.id || 'unknown'}`}` : raw;
  }).replace(/directions\[(\d+)\]/g, (raw, i) => project.directions[Number(i)] ? `direction:${project.directions[Number(i)].id}` : raw);
  path = path.replace(/plan:([\w-]+)\.segments\[(\d+)\]/g, (raw, id, i) => {
    const segment = [...project.plans, ...project.scripts].find(p => p.directionId === id)?.segments[Number(i)];
    return segment ? `plan:${id}/segment:${segment.id}` : raw;
  });
  return { ...issue, path };
}

export function issueLocation(project: Project, issue: Issue) {
  const stable = stableIssue(issue, project), id = stable.path.match(/(?:plan:|direction:)([\w-]+)/)?.[1];
  const index = project.plans.findIndex(p => p.directionId === id), plan = project.plans[index];
  const sid = stable.path.match(/segment:([\w-]+)/)?.[1], segment = plan?.segments.findIndex(s => s.id === sid) ?? -1;
  const title = project.directions.find(d => d.id === id)?.title;
  return { index, elementId: segment >= 0 ? `prompt-segment-${id}-${sid}` : 'prompt-overview', label: title ? `「${title}」${segment >= 0 ? ` · 第${segment + 1}段` : ' · 方案说明'}` : '商品资料或整体策划（请核对资料，也可让AI重新检查）' };
}

export function detailedIssueLocation(project: Project, issue: Issue) {
  const base = issueLocation(project, issue), path = stableIssue(issue, project).path;
  const directionId = path.match(/(?:plan:|direction:)([\w-]+)/)?.[1];
  const segmentId = path.match(/segment:([\w-]+)/)?.[1];
  const segment = project.plans.find(p => p.directionId === directionId)?.segments.find(s => s.id === segmentId);
  const marker = path.match(/\.shots\[(\d+)\](?:\.(visual|action|camera|speech))?/);
  const refWarning = /^第(\d+)镜尚未指定参考对象$/.exec(issue.message);
  const shotIndex = marker ? Number(marker[1]) : refWarning ? Number(refWarning[1]) - 1 : undefined;
  const module = path.match(/\.modules\.(character|product|scene|motion|dialogue|boundaries)\b/)?.[1];
  const field = module ? `modules.${module}` : marker?.[2] || (/\.continuity\b/.test(path) ? 'continuity' : undefined);
  let original = '';
  if (segment && field?.startsWith('modules.')) original = segment.modules[field.slice(8) as keyof typeof segment.modules];
  else if (segment && field === 'continuity') original = segment.continuity;
  else if (segment && shotIndex !== undefined && segment.shots[shotIndex]) original = field ? String(segment.shots[shotIndex][field as keyof typeof segment.shots[number]] ?? '') : segment.shots[shotIndex].visual;
  const suffix = refWarning && segment?.shots[shotIndex!] ? `shot-settings-${shotIndex}` : field && original ? `field-${field}${shotIndex === undefined ? '' : `-${shotIndex}`}` : '';
  return { ...base, directionId, segmentId, shotIndex, field, original, referenceReminder: !!refWarning && issue.severity === 'warning', elementId: suffix ? `${base.elementId}-${suffix}` : base.elementId, label: `${base.label.replace(/第(\d+)段/g, '第$1部分')}${shotIndex === undefined ? '' : ` · 第${shotIndex + 1}镜`}` };
}
