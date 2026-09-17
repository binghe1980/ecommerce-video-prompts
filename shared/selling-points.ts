import { defaultBrief, type Project, type Issue } from './schema.ts';

export function hasProductName(p: Project) {
  const name = p.brief.name.trim();
  return !!name && name !== defaultBrief.name && !['商品', '产品', '未命名'].includes(name);
}
// Only absent facts qualify. Broken evidence or deliberate deselection is not absence.
export function identityDraft(p: Project) {
  return !!p.analysis && hasProductName(p) && !p.analysis.identityQuestion?.trim()
    && !p.analysis.claims.some(c => c.status === 'supported' || c.status === 'conflicting')
    && !(p.sellingPointIds?.length);
}

export function creativeContext(p: Project) {
  const claims = selectedClaims(p);
  const ids = new Set(claims.map(c => c.id));
  const dimensions = p.analysis?.facets.filter(f => f.points.some(point => point.claimIds.length && point.claimIds.every(id => ids.has(id)))).length || 0;
  return { mode: identityDraft(p) ? 'identity' : claims.length >= 3 && dimensions >= 2 ? 'connected' : 'focused',
    factIds: claims.map(c => c.id),
    approach: identityDraft(p) ? '围绕明确品类的购买情境写完整场景草稿，不宣称这款商品的独有优势。'
      : claims.length >= 3 && dimensions >= 2 ? '组织主要卖点、消费者好处和有据演示，形成完整说服链，不逐条堆参数。'
      : '讲透有限的真实特点，用不同购买情境、人物互动与选择变化丰富内容，不追加商品属性。' };
}

export function evidenceTexts(p: Project) {
  const sources = new Map(p.sources.filter(s => s.status === 'available').map(s => [s.id, s.text]));
  for (const reading of p.analysis?.imageReadings || []) {
    if (reading.certainty === 'clear' && p.assets.some(a => a.id === reading.assetId && a.role === 'product') && !p.sources.some(s => s.id === reading.assetId)) {
      const previous = sources.get(reading.assetId);
      sources.set(reading.assetId, previous === undefined ? reading.text : previous + '\n' + reading.text);
    }
  }
  return sources;
}
export function usableClaims(p: Project) {
  const claims = p.analysis?.claims || [];
  return claims.filter(c => c.status === 'supported' && c.text.trim() && claims.filter(x => x.id === c.id).length === 1 && c.refs.length > 0 && c.refs.every(r => evidenceContains(p, r.sourceId, r.quote)));
}
export function evidenceContains(p: Project, sourceId: string, quote: string) {
  if (!quote.trim()) return false;
  const source = p.sources.find(s => s.id === sourceId);
  if (source) return source.status === 'available' && source.text.includes(quote);
  return p.assets.some(a => a.id === sourceId && a.role === 'product') && !!p.analysis?.imageReadings?.some(r => r.assetId === sourceId && r.certainty === 'clear' && r.text.includes(quote));
}
export function selectedClaimIds(p: Project): string[] {
  if (p.sellingPointIds !== undefined) return p.sellingPointIds;
  const usable = usableClaims(p), previous = new Set(p.directions.flatMap(d => d.claimIds));
  // Preserve existing creations on upgrade; only new analyses get the compact default.
  return (previous.size ? usable.filter(c => previous.has(c.id)) : usable.slice(0, 3)).map(c => c.id);
}
export function selectedClaims(p: Project) {
  const selected = new Set(selectedClaimIds(p));
  return usableClaims(p).filter(c => selected.has(c.id));
}
export function analysisAttention(p: Project): Issue[] {
  if (!p.analysis) return [{ severity: 'blocker', path: 'analysis', message: '先提炼这款商品的卖点。', suggestion: '补充商品介绍，然后点击“提炼商品卖点”。' }];
  if (p.analysis.identityQuestion?.trim()) return [{ severity: 'blocker', path: 'analysis/identity', message: p.analysis.identityQuestion, suggestion: '在下方补充这次要卖的商品名称或型号，再重新提炼。' }];
  if (!selectedClaims(p).length && !identityDraft(p)) return [{ severity: 'blocker', path: 'analysis/selection', message: usableClaims(p).length ? '还没有选用本次要表达的卖点。' : '还需要确认商品名称，或纠正一处无法核对的资料。', suggestion: usableClaims(p).length ? '选用下方任意一个卖点即可，不必全部选择。' : '补充明确的商品名称；已有冲突或引用有误时请纠正资料，不必补齐全部参数。' }];
  return [];
}
export function creativeAnalysis(p: Project) {
  if (!p.analysis) return null;
  const claims = selectedClaims(p), ids = new Set(claims.map(c => c.id));
  return { ...p.analysis, summary: identityDraft(p) ? `当前商品称呼：${p.brief.name}；未提供可引用的独有特点。` : claims.map(c => c.text + (c.qualifiers ? `（${c.qualifiers}）` : '')).join('；'), claims,
    facets: p.analysis.facets.map(f => ({ ...f, points: f.points.filter(x => x.claimIds.length && x.claimIds.every(id => ids.has(id))), missing: '本次不使用没有已选卖点依据的推导。' })),
    questions: [], identityQuestion: p.analysis.identityQuestion || '' };
}
