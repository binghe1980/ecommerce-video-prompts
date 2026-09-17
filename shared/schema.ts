import { z } from 'zod';

export const dimensions = ['功能', '效果', '情绪', '信任', '差异化'] as const;
export const templates = ['机制促销', '痛点', '剧情', '场景', '种草', '证据'] as const;
const text = z.string().max(12000);
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
export const roleSchema = z.enum(['product', 'person', 'scene', 'other']);
export const sourceSchema = z.object({ id, type: z.enum(['intro', 'web', 'pasted']), label: text, url: text, text: z.string().max(50000), readAt: text, status: z.enum(['available', 'unavailable']), error: text });
export const assetSchema = z.object({ id, label: z.string().max(120), description: z.string().max(2000).optional(), role: roleSchema, mime: z.enum(['image/png', 'image/jpeg', 'image/webp']), file: id });
export const briefSchema = z.object({ name: z.string().min(1).max(120), variant: z.string().max(120), introduction: z.string().max(20000), character: text, tone: z.string().max(500), duration: z.number().int().min(3).max(600).nullable(), allowLong: z.boolean(), auxiliaryCount: z.number().int().min(0).max(5), consent: z.boolean(), creativeStyle: z.enum(['auto', 'story', 'hook', 'selling', 'ugc']).optional() });
export const claimSchema = z.object({ id, text, status: z.enum(['supported', 'unresolved', 'conflicting']), qualifiers: text, refs: z.array(z.object({ sourceId: id, quote: z.string().max(3000) })).max(8) });
export const analysisSchema = z.object({ summary: text, claims: z.array(claimSchema).max(40), facets: z.array(z.object({ dimension: z.enum(dimensions), points: z.array(z.object({ benefit: text, claimIds: z.array(id).max(10) })).max(6), missing: text })).length(5), audiences: z.array(z.object({ label: text, reason: text })).min(1).max(8), scenarios: z.array(z.object({ label: text, need: text, value: text })).min(1).max(8), questions: z.array(text).max(12), identityQuestion: z.string().max(500).default(''), imageReadings: z.array(z.object({ assetId: id, text: z.string().max(6000), certainty: z.enum(['clear', 'uncertain']) })).max(9).default([]) });
export const directionSchema = z.object({ id, title: text, audience: text, scenario: text, buyReason: text, hook: text, hookType: z.enum(['猎奇', '痛点', '情感共鸣', '直观效果', '反常识']), types: z.array(z.enum(templates)).min(1).max(3), suitability: text, expression: z.string().max(1500).optional(), outline: z.string().max(3000).optional(), difference: text, claimIds: z.array(id).max(12), selected: z.boolean(), primary: z.boolean() });
export const directionsSchema = z.array(directionSchema).max(8).superRefine((directions, context) => {
  const ids = new Set<string>();
  directions.forEach((direction, index) => {
    if (ids.has(direction.id)) context.addIssue({ code: 'custom', path: [index, 'id'], message: '方向编号重复，请使用不同编号。' });
    ids.add(direction.id);
  });
});
export const shotSchema = z.object({ start: z.number().nonnegative(), end: z.number().positive(), visual: text, action: text, camera: text, speech: text, claimIds: z.array(id).max(12), referenceKeys: z.array(id).max(9).optional() });
export const moduleNames = { character: '人物形象', product: '产品属性', scene: '拍摄视角 / 场景', motion: '镜头运动', dialogue: '台词对应', boundaries: '边界限定' } as const;
export const modulesSchema = z.object({ character: text, product: text, scene: text, motion: text, dialogue: text, boundaries: text });
export const segmentSchema = z.object({ id, duration: z.number().positive().max(15), objective: text, productPresentation: text, modules: modulesSchema, shots: z.array(shotSchema).min(1).max(10), refs: z.array(z.object({ key: id, role: roleSchema, assetId: id.nullable(), label: text, scope: text })).max(9), continuity: text, intent: z.object({ audience: text, pain: text, purpose: text, rationale: text, claimIds: z.array(id).max(12), tone: text }) });
export const planSchema = z.object({ directionId: id, totalSeconds: z.number().positive().max(600), durationRationale: text, script: text, segments: z.array(segmentSchema).min(1).max(120) });
// The script is a finished intermediate artifact, not an early prompt bundle.
export const scriptSegmentSchema = segmentSchema.omit({ modules: true, refs: true, continuity: true }).extend({ shots: z.array(shotSchema.omit({ referenceKeys: true })).min(1).max(10) });
export const scriptPlanSchema = planSchema.extend({ segments: z.array(scriptSegmentSchema).min(1).max(120) });
export const issueSchema = z.object({ severity: z.enum(['blocker', 'warning']), path: text, message: text, suggestion: text });
export const auditSchema = z.object({ issues: z.array(issueSchema).max(60) });
export const stageSchemas = { analysis: analysisSchema, directions: z.object({ directions: directionsSchema.min(1) }), scripts: z.object({ plans: z.array(scriptPlanSchema).min(1).max(6) }), prompts: z.object({ plans: z.array(planSchema).min(1).max(6) }), audit: auditSchema };
export type Stage = keyof typeof stageSchemas;
export type Brief = z.infer<typeof briefSchema>;
export type Source = z.infer<typeof sourceSchema>;
export type Asset = z.infer<typeof assetSchema>;
export type Analysis = z.infer<typeof analysisSchema>;
export type Direction = z.infer<typeof directionSchema>;
export type Segment = z.infer<typeof segmentSchema>;
export type VideoPlan = z.infer<typeof planSchema>;
export type ScriptPlan = z.infer<typeof scriptPlanSchema>;
export type Issue = z.infer<typeof issueSchema>;
export type Project = { id: string; productId: string; creationName: string; sellingPointIds?: string[]; pendingScriptDirectionIds?: string[]; durationOverrides?: Record<string, number>; revision: number; updatedAt: string; brief: Brief; sources: Source[]; assets: Asset[]; analysis: Analysis | null; directions: Direction[]; scripts: ScriptPlan[]; plans: VideoPlan[]; stale: Stage[]; audit: { revision: number; issues: Issue[] } | null; scriptAudit?: { revision: number; issues: Issue[] } | null };
export const defaultBrief: Brief = { name: '未命名商品', variant: '', introduction: '', character: '', tone: '自然、直接，像日常介绍，不夸张', duration: null, allowLong: false, auxiliaryCount: 3, consent: false };

// Keep model contracts finite and closed. Empty information remains explicit, not invented.
export function outputSchema(stage: Stage) {
  // Legacy stored directions may omit new copy, but strict model responses must
  // declare every field required; new generations always explain their strategy.
  const schema = stage === 'directions' ? z.object({ directions: z.array(directionSchema.required({ expression: true, outline: true })).min(1).max(8) }) : stageSchemas[stage];
  return z.toJSONSchema(schema, { target: 'draft-7' });
}
