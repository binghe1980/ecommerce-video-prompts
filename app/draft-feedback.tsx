import React from 'react';
import type { Project } from '../shared/schema.ts';
import { creativeContext } from '../shared/selling-points.ts';

export function DraftFeedback({ project, value, onChange, onRewrite, onSupplement, facts, onFactsChange }: {
  project: Project; value: string; onChange: (text: string) => void;
  onRewrite: () => void; onSupplement: (text: string) => Promise<boolean>;
  facts: string; onFactsChange: (text: string) => void;
}) {
  const context = creativeContext(project);
  return <section className="panel draft-feedback" aria-label="看稿后调整">
    <h2>哪里不对味？说一句就好</h2>
    {context.mode !== 'connected' && <p>{context.mode === 'identity'
      ? '先给你一版场景草稿：目前只确定商品是什么，不替它编独有卖点。看看情节和语气是否合适。'
      : '这版围绕已有特点展开了生活情境。人物互动和场景是创意安排，不代表真实顾客经历。'}</p>}
    <label className="field"><span>让 AI 怎么改这套脚本</span><textarea aria-label="让 AI 怎么改这套脚本" rows={3} maxLength={3000} value={value} onChange={e => onChange(e.target.value)} placeholder="比如：别像读说明书，改成朋友之间有点反差的小剧情，开头直接出现商品。" /></label>
    <div className="button-row"><button className="primary" disabled={!value.trim()} onClick={onRewrite}>只重写当前脚本</button></div>
    <p>以这套原稿为底稿调整，其他方案不动。只想改某一段，请用该段下方的“让 AI 只调整本段”。</p>
    <details className="advanced"><summary>我还想补充商品的真实情况</summary>
      <p>这里写新发现的功能、参数或纠正信息，不是改文风。保存后只重新提炼资料，旧脚本保留并标为待更新，不自动重写所有方案。</p>
      <label className="field"><span>补充的商品事实</span><textarea aria-label="补充的商品事实" rows={3} maxLength={20000} value={facts} onChange={e => onFactsChange(e.target.value)} placeholder="写你确定的商品情况；不确定的可以不写。" /></label>
      <button disabled={!facts.trim()} onClick={async () => { if (await onSupplement(facts)) onFactsChange(''); }}>保存资料并重新提炼</button>
    </details>
  </section>;
}
