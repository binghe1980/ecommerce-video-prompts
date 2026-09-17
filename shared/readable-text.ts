import type { Project } from './schema.ts';

const escape = (s: string) => s.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&');
/** Presentation only: preserve literal quotations, reference tokens and the evidence ledger. */
export function readableText(text: string, project: Project): string {
  const sources = [...project.sources.map(s => ({ id:s.id, label:'资料「'+s.label+'」' })), ...project.assets.map(a => ({ id:a.id, label:({product:'商品',person:'人物',scene:'场景',other:'参考'})[a.role]+'图片「'+a.label+'」' }))];
  const sourceName = (id: string) => sources.find(s => s.id === id)?.label || '未匹配资料（待核实）';
  const claimName = (id: string) => { const c = project.analysis?.claims.find(c => c.id === id); return c ? '「'+c.text.replace(/[。；]$/, '')+'」' : '未匹配商品依据（待核实）'; };
  const parts = text.split(/(\{\{ref:[^}]+\}\}|“[^”]*”|"[^"\n]*"|「[^」]*」)/g);
  let recordContext = '';
  return parts.map((part, index) => {
    if (/^(?:\{\{ref:|[“"「])/.test(part)) return part;
    return part.split(/([。\n])/).map((fragment, n, fragments) => {
    if (/^[。\n]$/.test(fragment)) { recordContext = ''; return fragment; }
    recordContext += fragment;
    const provenance = /依据|素材|来源|事实|标示|sourceId\s*=|quote\s*=/.test(recordContext);
    let value = fragment;
    // Known explicit references, not bare model names or literal English words.
    value = value.replace(/(?<![\w-])([\w-]+)\s+quote\s*[=：:]\s*/g, (_, id) => project.analysis?.claims.some(c => c.id === id) ? '原文' : '待核实依据的原文');
    if (provenance && n === fragments.length - 1 && /^[“"]/.test(parts[index + 1] || '')) value = value.replace(/(?<![\w-])(c\d+)\s*$/, (_, id) => project.analysis?.claims.some(c => c.id === id) ? '原文' : '待核实依据的原文');
    value = value.replace(/\bquote\s*[=：:]\s*/g, '原文：');
    value = value.replace(/(区分沿用)(c\d+)(?=限定)/g, (_, prefix, id) => prefix + claimName(id));
    value = value.replace(/(虽有)(c\d+)(?=限定支持)/g, (_, prefix, id) => prefix + claimName(id));
    if (/依据|事实|标示|包装|选购偏好|识别品类|来源/.test(recordContext)) value = value.replace(/(以|用|沿用|承接|把|依据[：:]?)(c\d+(?:(?:、|至|到)c\d+)*)(?=限定|识别品类|对应|的(?:包装依据|原包装)|均来自|，来源)/g, (_, prefix, list) => prefix + list.split('、').map((item: string) => {
      const range = item.match(/^c(\d+)[至到]c(\d+)$/);
      if (!range) return claimName(item);
      const ids = (project.analysis?.claims || []).filter(c => /^c\d+$/.test(c.id) && Number(c.id.slice(1)) >= Number(range[1]) && Number(c.id.slice(1)) <= Number(range[2])).map(c => c.id);
      const missing = ids.length !== Number(range[2]) - Number(range[1]) + 1;
      return [ids.map(claimName).join('、'), missing ? '该范围还有未匹配商品依据（待核实）' : ''].filter(Boolean).join('、');
    }).join('、'));
    if (/依据|事实|标示|包装|选购偏好|识别品类|来源/.test(recordContext)) value = value.replace(/(依据|关联|连接|选用|以|用)(c\d+)(?:至|到)(c\d+)(?=承接|连接|[，。；])/g, (_, prefix, from, to) => {
      const ids = (project.analysis?.claims || []).filter(c => /^c\d+$/.test(c.id) && Number(c.id.slice(1)) >= Number(from.slice(1)) && Number(c.id.slice(1)) <= Number(to.slice(1))).map(c => c.id);
      const missing = ids.length !== Number(to.slice(1)) - Number(from.slice(1)) + 1;
      return prefix + [ids.map(claimName).join('、'), missing ? '该范围还有未匹配商品依据（待核实）' : ''].filter(Boolean).join('、');
    });
    if (/依据|事实|标示|包装|选购偏好|识别品类|来源/.test(recordContext)) {
      value = value.replace(/(依据|关联|连接|选用|解释|来自|基于|仅使用已选)(c\d+)(?![\w-])/g, (_, prefix, id) => prefix + claimName(id));
      value = value.replace(/([以用])(c\d+)(?=原标示|连接|承接)/g, (_, prefix, id) => prefix + claimName(id));
    }
    // Resolve source labels last so their literal names are never reinterpreted.
    value = value.replace(/\bsourceId\s*[=：:]\s*([\w-]+)/g, (_, id) => '来源：'+sourceName(id));
    for (const source of sources) {
      const id = escape(source.id);
      value = value.replace(new RegExp('(素材|来源|来自)(\\s*)'+id+'(?![\\w-])', 'g'), (_, prefix) => prefix + source.label);
      value = value.replace(new RegExp('〔'+id+'〕', 'g'), '〔'+source.label+'〕');
    }
    return value.replace(/依据均来自来源：/g, '依据来自');
    }).join('');
  }).join('');
}

export const isMetadataIssue = (i: { severity: string; message: string }) => i.severity === 'warning' && (i.message === '制作指令中混入了内部资料记录' || /模块混入/.test(i.message) && /依据记录/.test(i.message));
