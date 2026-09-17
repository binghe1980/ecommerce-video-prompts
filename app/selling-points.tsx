import React, { useEffect, useRef, useState } from 'react';
import type { Project } from '../shared/schema.ts';
import { analysisAttention, selectedClaimIds, usableClaims, identityDraft } from '../shared/selling-points.ts';

export function SellingPoints({ project, onSelect, onSupplement, onRegenerate }: {
  project: Project; onSelect: (ids: string[]) => void; onSupplement: (text: string) => Promise<boolean>; onRegenerate: () => void;
}) {
  const [editing, setEditing] = useState(false), [text, setText] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const analysis = project.analysis, usable = usableClaims(project), ids = selectedClaimIds(project), attention = analysisAttention(project);
  useEffect(() => { setText(''); setEditing(false); }, [project.id]);
  function supplement(value = '') { setText(value); setEditing(true); requestAnimationFrame(() => input.current?.focus()); }
  if (!analysis) return <section className="panel"><h2>还没有提炼商品卖点</h2><p>写下商品介绍后，AI 会选出适合表达的重点。</p><button onClick={onRegenerate}>提炼商品卖点</button></section>;
  const primary = usable.slice(0, 3), others = usable.slice(3), skipped = analysis.claims.filter(c => !usable.some(x => x.id === c.id));
  const renderClaim = (c: typeof usable[number]) => {
    const selected = ids.includes(c.id);
    const benefit = analysis.facets.flatMap(f => f.points).find(x => x.claimIds.includes(c.id) && x.claimIds.every(id => usable.some(c => c.id === id)))?.benefit;
    return <article className={`selling-point ${selected ? 'chosen' : ''}`} key={c.id} id={`selling-claim-${c.id}`} tabIndex={-1}>
      <div className="row"><h3>{c.text}</h3><button className="text-button" aria-label={`${selected ? '本次不用' : '选用'}：${c.text}`} aria-pressed={selected} onClick={() => onSelect(selected ? ids.filter(id => id !== c.id) : [...ids, c.id])}>{selected ? '本次不用' : '选用这个卖点'}</button></div>
      {benefit && benefit !== c.text && <p>{benefit}</p>}
      {c.qualifiers && <small>注意：{c.qualifiers}</small>}
      <div className="selling-actions"><span className="muted">{selected ? '已选用' : '本次不使用'}</span><button className="text-button" onClick={() => supplement(`关于“${c.text}”，实际情况是：`)}>修改说明</button></div>
      <details className="point-source"><summary>查看商品资料依据</summary>{c.refs.map((r, i) => <div key={i}><small>{project.sources.find(s => s.id === r.sourceId)?.label || project.assets.find(a => a.id === r.sourceId)?.label || '商品资料'}</small><blockquote>{r.quote}</blockquote></div>)}<small>依据来自你提供的资料或包装文字，请核对图片识别；不代表独立认证。</small></details>
    </article>;
  };
  return <div className="selling-page" id="selling-overview" tabIndex={-1}>
    <section className="panel product-summary"><div className="panel-heading"><h2>商品概括</h2><button className="text-button" onClick={() => supplement('这款商品的实际情况是：')}>理解有误？纠正一下</button></div><p>{analysis.summary}</p></section>
    {project.stale.includes('analysis') && <section className="quiet-note" role="status"><strong>商品资料有更新</strong><p>下面保留的是上次结果。重新提炼后，再继续创作。</p><button onClick={onRegenerate}>重新提炼卖点</button></section>}
    {attention.length > 0 && <section className="selling-attention" id="selling-points-attention" tabIndex={-1} role="region" aria-label="需要处理的问题"><h2>先处理这一件事</h2>{attention.map((issue, i) => <div key={i}><p>{issue.message}</p><small>{issue.suggestion}</small></div>)}<div className="button-row">{usable.length && !analysis.identityQuestion ? <button onClick={() => onSelect(usable.slice(0, 3).map(c => c.id))}>使用推荐卖点</button> : null}<button onClick={() => supplement()}>在这里补充资料</button></div></section>}
    <section className="panel"><div className="panel-heading"><h2>{identityDraft(project) ? '先看一版场景草稿' : '建议重点讲这些'}</h2><span hidden={identityDraft(project)}>{ids.filter(id => usable.some(c => c.id === id)).length} 个已选用</span></div><p className="selling-help">{identityDraft(project) ? '先围绕购买场景和表达方式创作，暂不宣称这款商品的独有优势。' : '已有依据的卖点在这里选择，不必逐条确认；选用变化不会自动改写旧稿。'}</p>{usable.some(c => !ids.includes(c.id)) && <p>还有 {usable.filter(c => !ids.includes(c.id)).length} 项有依据的卖点未选用。<button onClick={() => onSelect(usable.map(c => c.id))}>选用全部有依据的卖点</button></p>}{primary.map(renderClaim)}{others.length > 0 && <details className="advanced"><summary>其他可用卖点 · {others.length} 个{others.some(c => ids.includes(c.id)) ? '（含已选用）' : ''}</summary>{others.map(renderClaim)}</details>}{!usable.length && <p>{identityDraft(project) ? '目前只确定商品身份，可以先看场景草稿，不用现在补齐参数。有真实特点时再补充。' : '请先处理上方提示；不必补齐所有商品资料。'}</p>}</section>
    <section className="supplement-section"><button className="text-button" onClick={() => supplement()}>＋ 补充或纠正商品资料</button>{editing && <div className="panel"><h2>补充真实情况</h2><p className="muted">写你确定的功能、特点，或说明哪里理解错了。这里只补充事实，不需要填写专业字段。</p><label className="field"><span>补充商品资料</span><textarea ref={input} aria-label="补充商品资料" rows={4} maxLength={20000} value={text} onChange={e => setText(e.target.value)} /></label><div className="button-row"><button className="primary" disabled={!text.trim()} onClick={async () => { if (await onSupplement(text)) { setText(''); setEditing(false); } }}>保存资料并重新提炼</button><button onClick={() => setEditing(false)}>取消</button></div></div>}</section>
    {skipped.length > 0 && <details className="advanced skipped-points"><summary>暂不使用的信息 · {skipped.length} 项，无需全部补齐</summary><p>这些信息缺少可核对的依据或存在冲突，不会作为本次卖点。有需要时再补充。旧版分析中的图片信息可通过重新提炼恢复识别。</p><button onClick={onRegenerate}>重新读取商品资料与图片</button>{skipped.map((c, i) => <div className="skipped-point" key={`${c.id}/${i}`} id={`selling-claim-${c.id}`} tabIndex={-1}><p>{c.text}</p><button className="text-button" onClick={() => supplement(`关于“${c.text}”，补充的真实资料是：`)}>补充这条资料</button></div>)}</details>}
    <details className="advanced analysis-details"><summary>查看 AI 的分析说明（可选）</summary><p className="muted">以下用于辅助判断，不需要逐项修改或确认。人群和场景将在下一步组合成具体视频方向。</p>{analysis.facets.map((f, i) => <div key={i}><h3>{f.dimension}</h3><p>{f.points.map(p => p.benefit).join('；') || f.missing || '本次暂无相关信息。'}</p></div>)}<h3>可能适合的人群与场景</h3>{analysis.audiences.map((a, i) => <p key={i}>{a.label}：{a.reason}</p>)}{analysis.scenarios.map((s, i) => <p key={i}>{s.label}：{s.need}</p>)}{analysis.questions.length > 0 && <><h3>以后可补充的信息（不影响已有卖点继续）</h3>{analysis.questions.map((q, i) => <p key={i}>{q}</p>)}</>}</details>
  </div>;
}
