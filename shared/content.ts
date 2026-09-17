import { dimensions, moduleNames, type Project, type Issue, type Segment, type Stage, type VideoPlan } from './schema.ts';

import { analysisAttention, creativeAnalysis, selectedClaims, evidenceContains, identityDraft } from './selling-points.ts';
import { shotReferenceKeys } from './shot-settings.ts';
import { readableText } from './readable-text.ts';

const near = (a: number, b: number) => Math.abs(a - b) < 0.02;
// Inspection and compilation share exactly the same editable prompt body.
function promptBody(segment: Segment, render: (value: string) => string = value => value, offset = 0) {
  return [
    `表达任务：${render(segment.objective)}`, `商品呈现：${render(segment.productPresentation)}`,
    ...Object.entries(moduleNames).map(([key, label]) => `${label}：${render(segment.modules[key as keyof typeof moduleNames])}`),
    '逐镜头安排：', ...segment.shots.map(s => `${Number((s.start + offset).toFixed(2))}–${Number((s.end + offset).toFixed(2))}秒｜${shotReferenceKeys(s).length ? '对象定位：' + shotReferenceKeys(s).map(key => `${render(`{{ref:${key}}}`)}（${segment.refs.find(r => r.key === key)?.label || '未找到角色'}）`).join('、') + '；' : ''}画面：${render(s.visual)}；动作：${render(s.action)}；机位/运镜：${render(s.camera)}；台词：${s.speech ? `“${render(s.speech)}”` : '无口播，保持自然环境声。'}`),
    `衔接：${render(segment.continuity)}`,
  ];
}
const roleLabel = { product: '商品', person: '人物', scene: '场景', other: '其他' };
const referenceScope = (ref: Segment['refs'][number], asset?: Project['assets'][number]) => [ref.scope, asset?.description ? `商家图片限定：${asset.description}` : ''].filter(Boolean).join('；');
const externalTag = /@(?:图片|image|视频|video)\s*\d+/i;
export function inspect(project: Project, stage: Stage = 'prompts'): Issue[] {
  const issues: Issue[] = [];
  const add = (path: string, message: string, suggestion: string, severity: Issue['severity'] = 'blocker') => issues.push({ path, message, suggestion, severity });
  const claims = new Map(selectedClaims(project).map(c => [c.id, c]));
  issues.push(...analysisAttention(project));
  const assets = new Map(project.assets.map(a => [a.id, a]));
  function claimRefs(ids: string[], path: string) {
    for (const id of ids) if (claims.get(id)?.status !== 'supported') add(path, `卖点 ${id} 缺少可用依据或尚有冲突`, '补充资料或移除这条肯定式表述。');
  }
  if (project.analysis) {
    if (new Set(project.analysis.claims.map(c => c.id)).size !== project.analysis.claims.length) add('analysis', '事实编号重复', '重新提炼即可，不需要手动处理编号。', 'warning');
    for (const c of project.analysis.claims) if (c.status === 'supported') {
      if (!c.refs.length) add(`claim:${c.id}`, '肯定式商品表述没有来源', '本次暂不使用；如需使用，请补充商品资料。', 'warning');
      for (const ref of c.refs) if (!evidenceContains(project, ref.sourceId, ref.quote)) add(`claim:${c.id}`, '来源片段并不在已读取资料中', '本次暂不使用；如需使用，请补充真实原文。', 'warning');
    }
    if (new Set(project.analysis.facets.map(x => x.dimension)).size !== dimensions.length) add('analysis', '五维卖点不完整或重复', '内部分析待完善；已有可用卖点仍可继续。', 'warning');
    for (const facet of creativeAnalysis(project)!.facets) for (const p of facet.points) { claimRefs(p.claimIds, `facet:${facet.dimension}`); if (!p.claimIds.length) add(`facet:${facet.dimension}`, '卖点好处没有依据关联', '关联可用事实或列为缺资料。'); }
  }
  if (stage !== 'analysis') {
    if (new Set(project.directions.map(d => d.id)).size !== project.directions.length) add('directions', '方向编号重复', '所有候选方向都必须使用独立编号，不能共用内容包。');
    const selected = project.directions.filter(x => x.selected);
    if (!selected.length || selected.length > 6) add('directions', '请选择 1–6 个想制作的方案', '不必选满推荐数量，保留你想用的方案即可。');
    const fingerprints = new Set<string>();
    for (const d of selected) {
      claimRefs(d.claimIds, `direction:${d.id}`);
      if (!d.claimIds.length && !identityDraft(project)) add(`direction:${d.id}`, '购买理由未关联商品事实', '至少选择一个资料支持的卖点。');
      const fp = `${d.audience}|${d.scenario}|${d.buyReason}`.replace(/\s/g, '');
      if (fingerprints.has(fp)) add(`direction:${d.id}`, '方向策略重复', '调整人群、场景或购买理由，不能只换标题。');
      fingerprints.add(fp);
    }
  }
  if (stage === 'analysis' || stage === 'directions') return issues;
  const selected = project.directions.filter(x => x.selected);
  const plans = (stage === 'scripts' ? project.scripts : project.plans).filter(p => selected.some(d => d.id === p.directionId));
  for (const d of selected) if (plans.filter(x => x.directionId === d.id).length !== 1) add(`direction:${d.id}`, '此方向需要且只能有一份完整内容包', '为所有主辅方向分别完成当前步骤，不能缺失或重复。');
  if (new Set(plans.map(x => x.directionId)).size !== plans.length) add('plans', '同一方向存在重复内容包', '保留每个方向的当前版本。');
  for (const plan of plans) {
    const pp = `plan:${plan.directionId}`;
    const spoken = plan.segments.flatMap(s => s.shots.map(x => x.speech).filter(Boolean)).join('\n');
    if (spoken.replace(/\s/g, '') !== plan.script.replace(/\s/g, '')) add(pp, '完整口播与逐镜台词不一致', '在脚本步骤修改逐镜台词并同步口播稿；不要维护两份不同的台词。');
    if (!selected.some(d => d.id === plan.directionId)) add(pp, '内容包不属于当前选中方向', '重新生成所选方向，或重新选中该方向。');
    const requestedDuration = project.durationOverrides?.[plan.directionId] ?? project.brief.duration;
    if (requestedDuration !== null && !near(requestedDuration, plan.totalSeconds)) add(pp, '总时长与用户要求不一致', '按指定总时长重新分配段落。');
    if (plan.totalSeconds > 60) add(pp, '全片超过一分钟', '建议聚焦一个痛点精简；如确需更长，请明确勾选允许长片。', project.brief.allowLong ? 'warning' : 'blocker');
    if (!near(plan.segments.reduce((sum, s) => sum + s.duration, 0), plan.totalSeconds)) add(pp, '各段合计不等于全片时长', '调整各段时间，使合计等于目标时长。');
    const segmentIds = new Set<string>();
    for (const s of plan.segments) {
      const sp = `${pp}/segment:${s.id}`;
      if (segmentIds.has(s.id)) add(sp, '段落编号重复', '给每段使用唯一编号。');
      segmentIds.add(s.id);
      if (!(s.duration > 0 && s.duration <= 15)) add(sp, '单次生成段必须在15秒以内', '按表达任务拆为更短的生成段。');
      let time = 0;
      for (const shot of s.shots) {
        if (!near(time, shot.start) || shot.end <= shot.start) add(sp, '镜头局部时间有空档、重叠或非正时长', '从本段0秒开始连续安排镜头。');
        time = shot.end; claimRefs(shot.claimIds, sp);
        const count = [...shot.speech.replace(/[\s\p{P}\p{S}]/gu, '')].length;
        if (count > (shot.end - shot.start) * 4) add(sp, '台词可能无法自然说完', '删减台词、增加本镜时间或拆段，不要靠极端加速。', 'warning');
      }
      if (!near(time, s.duration)) add(sp, '镜头合计不等于本段时长', '最后一个镜头的结束时间应等于本段时长。');
      claimRefs(s.intent.claimIds, sp);
      if (Object.values(s.intent).some(v => typeof v === 'string' && !v.trim())) add(sp, '意图注释未写完整', '写清受众、痛点、目的、表达理由和调性。');
      // Empty references are valid for scene-setting/preferences/CTA. Semantic audit
      // still checks every assertion; an empty array is not evidence of truth.
      if (!s.objective.trim() || !s.productPresentation.trim()) add(sp, '本段表达任务或产品呈现不明确', '写清要展示哪个商品特征，产品在画面中如何出现。');
      if (!('modules' in s) || !('refs' in s) || !('continuity' in s)) {
        if (stage !== 'scripts') add(sp, '提示词尚未完成', '先完成六模块提示词，再进行检查与导出。');
        continue;
      }
      const full = s as Segment;
      full.shots.forEach((shot, i) => { if (!shotReferenceKeys(shot).length && full.refs.length) add(`${sp}.shots[${i}]`, `第${i + 1}镜尚未指定参考对象`, '如有商品或参考人物出镜，请在“逐镜对象与时间”中勾选对应参考；纯过渡镜头可不选。', 'warning'); });
      for (const [field, value] of Object.entries(full.modules)) if (/\b(?:sourceId|claimIds|analysis\.claims)\b|事实依据(?:为|是|：|:)素材/.test(value)) add(`${sp}.modules.${field}`, '制作指令中混入了内部资料记录', '保留可执行的商品外观、动作与原包装文字；把资料编号和证据记录放入意图注释，不作为视频模型的画面指令。', 'warning');
      if (stage === 'prompts' || stage === 'audit') for (const [key, label] of Object.entries(moduleNames)) if (!full.modules[key as keyof typeof moduleNames].trim()) add(sp, `${label}模块为空`, '补充可执行细节；没有人物或台词时明确说明。');
      const keys = new Set<string>();
      for (const ref of full.refs) {
        if (keys.has(ref.key)) add(sp, '素材引用角色键重复', '每个引用使用独立角色键。');
        keys.add(ref.key);
        if (ref.assetId) {
          const asset = assets.get(ref.assetId);
          if (!asset || asset.role !== ref.role) add(sp, '素材已删除或用途与引用不符', '重新选择同用途素材，不能让人物图覆盖商品。');
        }
        const referenceText = [ref.label, ref.scope, assets.get(ref.assetId || '')?.label || '', assets.get(ref.assetId || '')?.description || ''].join('\n');
        if (/\{\{ref:/.test(referenceText) || externalTag.test(referenceText)) add(sp, '素材引用说明含未编译标记或写死的外部编号', '素材名称和参考作用使用普通文字；角色标记只放在提示词正文中。');
      }
      const body = [...promptBody(full), ...Object.values(full.intent).filter(v => typeof v === 'string')].join('\n');
      for (const m of body.matchAll(/\{\{ref:([^}]+)\}\}/g)) if (!keys.has(m[1])) add(sp, `引用角色 ${m[1]} 不存在`, '补充引用对照或移除无效引用。');
      if (/\{\{ref:/.test(body.replace(/\{\{ref:[a-zA-Z0-9_-]{1,80}\}\}/g, ''))) add(sp, '素材角色标记格式不完整', '使用完整的 {{ref:角色键}} 标记。');
      if (externalTag.test(body)) add(sp, '正文写死了外部平台的素材编号', '使用素材角色标记，由当次导出自动编译编号。');
      if (!full.refs.some(r => r.role === 'product')) add(sp, '缺少商品参考角色', '添加商品图或明确的待补商品图占位。');
    }
    if (!plan.segments[0]?.productPresentation.trim()) add(pp, '前三秒商品识别未说明', '在首段明确第一帧商品位置和识别方式。');
  }
  return issues;
}

export function compileSegment(segment: Segment, project: Project, generic = false) {
  let index = 0;
  const tags = new Map<string, string>();
  const references = segment.refs.map((ref, position) => {
    const asset = project.assets.find(a => a.id === ref.assetId && a.role === ref.role);
    const tag = asset ? (generic ? `【${roleLabel[ref.role]}参考图${position + 1}】` : `@图片${++index}`) : `【待补${roleLabel[ref.role]}图${position + 1}】`;
    const scope = readableText(referenceScope(ref, asset), project);
    tags.set(ref.key, tag);
    return { ...ref, scope, asset: asset?.label || null, tag, instruction: asset ? `${tag} ← ${asset.label}；只参考：${scope}` : `${tag}：${ref.label}；${scope}；补图后再确认实际上传标签。` };
  });
  const replace = (value: string) => readableText(value, project).replace(/\{\{ref:([^}]+)\}\}/g, (_, key) => tags.get(key) || `【无效引用：${key}】`);
  const prompt = [
    `本次生成 ${segment.duration} 秒，竖屏9:16；以下时间均从本段0秒开始。`,
    `参考说明：\n${references.map(r => r.instruction).join('\n')}`,
    ...promptBody(segment, replace),
  ].join('\n\n');
  const note = compileIntent(segment, project, replace);
  return { prompt, note, references, needsAssets: references.some(r => !r.asset) };
}

function compileIntent(segment: Segment, project: Project, replace: (text: string) => string) {
  return [`针对谁：${segment.intent.audience}`, `痛点：${segment.intent.pain}`, `表达目的：${segment.intent.purpose}`, `为什么这样安排：${segment.intent.rationale}`, `调性判断：${segment.intent.tone}`, `商品依据：${segment.intent.claimIds.map(id => { const claim = project.analysis?.claims.find(c => c.id === id); return claim ? `${claim.text}〔${claim.refs.map(r => r.sourceId).join('、')}〕${claim.qualifiers ? `（${claim.qualifiers}）` : ''}` : `待核实 ${id}`; }).join('；')}`].map(replace).join('\n');
}

export function editReferenceText(segment: Segment, text: string, decode = false) {
  const roles = { product: '商品', person: '人物', scene: '场景', other: '其他' };
  return segment.refs.reduce((value, ref, i) => {
    const code = `{{ref:${ref.key}}}`, label = `【${roles[ref.role]}参考${i + 1}】`;
    return value.split(decode ? label : code).join(decode ? code : label);
  }, text);
}

export function compileWhole(plan: VideoPlan, project: Project, generic = false) {
  const refs = new Map<string, ReturnType<typeof compileSegment>['references'][number]>();
  const segmentTags = new Map<string, Map<string, string>>();
  let imageIndex = 0;
  for (const segment of plan.segments) {
    const tags = new Map<string, string>();
    for (const ref of compileSegment(segment, project, generic).references) {
      const identity = ref.asset ? `${ref.role}:${ref.assetId}` : `missing:${segment.id}:${ref.key}`;
      let shared = refs.get(identity);
      if (!shared) {
        const tag = ref.asset ? (generic ? `【${roleLabel[ref.role]}参考图${refs.size + 1}】` : `@图片${++imageIndex}`) : `【待补${roleLabel[ref.role]}图${refs.size + 1}】`;
        shared = { ...ref, tag, instruction: '' }; refs.set(identity, shared);
      } else if (!shared.scope.includes(ref.scope)) shared.scope += '；' + ref.scope;
      tags.set(ref.key, shared.tag);
    }
    segmentTags.set(segment.id, tags);
  }
  const references = [...refs.values()].map(r => ({ ...r, instruction: r.asset ? `${r.tag} ← ${r.asset}；只参考：${r.scope}` : `${r.tag}：${r.label}；${r.scope}；待补素材，不代表已经上传。` }));
  let offset = 0;
  const notes: string[] = [];
  const parts = plan.segments.map((segment, i) => {
    const start = offset; offset += segment.duration;
    const replace = (text: string) => readableText(text, project).replace(/\{\{ref:([^}]+)\}\}/g, (_, key) => segmentTags.get(segment.id)?.get(key) || `【无效引用：${key}】`);
    notes.push(`第${i + 1}部分意图\n${compileIntent(segment, project, replace)}`);
    return [`第${i + 1}部分：全片 ${start}–${offset} 秒`, '本部分动作说明中的局部秒数以本部分起点计算；下方逐镜时间为全片时间。', ...promptBody(segment, replace, start)].join('\n\n');
  });
  return { references, needsAssets: references.some(r => !r.asset), prompt: [`整片 ${plan.totalSeconds} 秒，竖屏9:16。逐镜使用全片时间，人物与商品跨段保持一致。`, '整片版为完整创作说明；请按目标模型支持的时长设置生成。若不支持整片一次生成，请使用每段不超过15秒的分段版，不要仅修改秒数而不调整内容。', `全片统一参考说明：\n${references.map(r => r.instruction).join('\n')}`, ...parts].join('\n\n'), note: notes.join('\n\n') };
}

export function copyBlockers(project: Project): string[] {
  const blockers = inspect(project).filter(i => i.severity === 'blocker').map(i => i.message);
  if (project.stale.length) blockers.push('内容尚未完成或未通过最终检查，请完成相应步骤。');
  if (!project.audit || project.audit.revision !== project.revision) blockers.push('本版修改尚未核对，请先保存并检查内容。');
  else blockers.push(...project.audit.issues.filter(i => i.severity === 'blocker').map(i => i.message));
  return [...new Set(blockers)];
}

export function exportScripts(project: Project, directionIds?: string[]) {
  const issues = [...inspect(project, 'scripts'), ...(project.scriptAudit?.issues || [])];
  if (['analysis', 'directions', 'scripts'].some(s => project.stale.includes(s as Stage)) || !project.scriptAudit || project.scriptAudit.revision !== project.revision || issues.some(i => i.severity === 'blocker')) throw new Error('先检查当前脚本并处理问题，再下载；不需要生成六模块提示词。');
  const scripts = project.scripts.filter(s => project.directions.some(d => d.id === s.directionId && d.selected) && (!directionIds || directionIds.includes(s.directionId)));
  if (!scripts.length) throw new Error('没有选中的脚本。');
  const output = `${project.brief.name}｜脚本与分镜\n仅文字创作，不保证成片或投放效果。\n\n` + scripts.map(p => {
    const d = project.directions.find(d => d.id === p.directionId);
    let offset = 0;
    return [`## ${d?.title || p.directionId} · ${p.totalSeconds}秒`, `受众：${d?.audience}\n购买理由：${d?.buyReason}${d?.expression ? '\n表现方式：' + d.expression : ''}${d?.outline ? '\n内容安排：' + d.outline : ''}`, p.script, ...p.segments.map(s => {
      const start = offset; offset += s.duration;
      return `第${start}–${offset}秒（本段${s.duration}秒）\n${s.shots.map(x => `${x.start}–${x.end}秒｜${x.visual}；${x.action}；${x.camera}\n台词：${x.speech}`).join('\n')}\n意图：${s.intent.purpose}\n为什么：${s.intent.rationale}\n依据：${s.intent.claimIds.map(id => (() => { const c = project.analysis?.claims.find(c => c.id === id); return c ? c.text + (c.qualifiers ? '（' + c.qualifiers + '）' : '') : id; })()).join('；')}`;
    })].join('\n\n');
  }).join('\n\n');
  return readableText(output, project);
}
export function exportText(project: Project, options: { notes: boolean; generic: boolean; directionIds?: string[]; layout?: 'segments' | 'whole' }) {
  const blocked = copyBlockers(project);
  if (blocked.length) throw new Error(`请先修正并重新检查：${blocked.slice(0, 3).join('；')}`);
  const plans = project.plans.filter(p => project.directions.some(d => d.id === p.directionId && d.selected) && (!options.directionIds || options.directionIds.includes(p.directionId)));
  if (!plans.length) throw new Error('还没有可导出的内容。');
  const warnings = inspect(project).filter(i => i.severity === 'blocker');
  const stale = project.stale.length > 0;
  const header = `${project.brief.name}｜${options.generic ? '通用自然语言版' : 'Seedance 2.5参考版'}\n版本 ${project.revision} · ${stale ? '待更新草稿' : warnings.length ? '待核实草稿' : '文字内容稿'}\n仅交付提示词；使用前按每段清单上传图片并核对平台实际标签。不保证成片或投放效果。`;
  const content = plans.map(plan => {
    const d = project.directions.find(d => d.id === plan.directionId)!;
    if (options.layout === 'whole') { const result = compileWhole(plan, project, options.generic); return [`## ${d.title} · 整片 ${plan.totalSeconds}秒`, options.notes ? [d.expression ? '表现方式：' + d.expression : '', d.outline ? '内容安排：' + d.outline : '', result.note].filter(Boolean).join('\n') : '', result.prompt].filter(Boolean).join('\n\n'); }
    let start = 0;
    const parts = plan.segments.map((s, i) => {
      const result = compileSegment(s, project, options.generic), location = `全片 ${start}–${start + s.duration} 秒`; start += s.duration;
      return [`### 第${i + 1}段 · ${s.duration}秒 · ${location}${result.needsAssets ? ' · 含待补素材' : ''}`, options.notes ? `意图注释\n${result.note}` : '', result.prompt].filter(Boolean).join('\n\n');
    });
    return [`## ${d?.primary ? '主推' : '辅助'}：${d?.title || plan.directionId} · ${plan.totalSeconds}秒`, options.notes ? `人群：${d?.audience}\n场景：${d?.scenario}\n购买理由：${d?.buyReason}\n开头：${d?.hook}\n类型：${d?.types.join('＋')}\n差异：${d?.difference}${d?.expression ? '\n表现方式：' + d.expression : ''}${d?.outline ? '\n内容安排：' + d.outline : ''}\n时长理由：${plan.durationRationale}\n\n完整口播\n${plan.script}` : '', ...parts].filter(Boolean).join('\n\n');
  }).join('\n\n');
  const selectedAnalysis = creativeAnalysis(project);
  const analysis = options.notes && selectedAnalysis ? `\n\n商品卖点\n${selectedAnalysis.summary}\n${selectedAnalysis.facets.map(f => `${f.dimension}：${[...new Set(f.points.flatMap(p => p.claimIds))].map(id => (() => { const c = selectedAnalysis.claims.find(c => c.id === id); return c ? c.text + (c.qualifiers ? '（' + c.qualifiers + '）' : '') : ''; })()).filter(Boolean).join('；') || '未采用此维度'}`).join('\n')}\n\n原始来源清单（供核对，不代表全部选用）\n${project.sources.map(s => `${s.label}｜${s.url || '用户提供文字'}｜${s.status === 'available' ? '可用资料' : '读取失败'}\n${s.text}`).join('\n\n')}` : '';
  return readableText(`${header}\n\n${content}${analysis}`, project);
}
