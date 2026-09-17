import React, { useEffect, useState } from 'react';
import type { Issue, Project } from '../shared/schema.ts';
import { detailedIssueLocation, stableIssue } from '../shared/repair.ts';
import { isReferenceReminder, issueKey } from '../shared/delivery-review.ts';
import { editReferenceText } from '../shared/content.ts';
import { readableText, isMetadataIssue } from '../shared/readable-text.ts';

export function issueText(project: Project, issue: Issue, text: string) {
  const target = detailedIssueLocation(project, issue), segment = project.plans.find(p => p.directionId === target.directionId)?.segments.find(s => s.id === target.segmentId);
  let value = readableText(segment ? editReferenceText(segment, text) : text, project);
  for (const plan of project.plans) plan.segments.forEach((s, i) => { value = value.split(s.id).join(`第${i + 1}部分`); });
  return value.replace(/analysis\.claims/g, '商品资料依据').replace(/intent\.claimIds|镜头claimIds/g, '对应的卖点依据').replace(/sourceId/g, '资料编号').replace(/\bquote\b/g, '引用原文').replace(/\bobjective\b/g, '表达任务').replace(/\bintent\b/g, '意图注释').replace(/\bdurationRationale\b/g, '时长说明');
}
export function storedIssueIndex(project: Project, issue: Issue) {
  return project.audit?.revision === project.revision ? project.audit.issues.findIndex(i => issueKey(stableIssue(i, project)) === issueKey(stableIssue(issue, project))) ?? -1 : -1;
}
export function canRepairIssue(project: Project, issue: Issue) {
  const loc = detailedIssueLocation(project, issue);
  return !isReferenceReminder(issue) && storedIssueIndex(project, issue) >= 0 && !project.stale.length && !!loc.segmentId && loc.index >= 0 && project.directions.some(d => d.id === loc.directionId && d.selected);
}
type Actions = { project: Project; onLocate: (issue: Issue) => void; onRepair: (issue: Issue) => void; dirty: boolean };
export function DeliveryReview({ project, issues, onLocate, onRepair, dirty }: Actions & { issues: Issue[] }) {
  const ignoredKey = `ecommerce-review-ignored:${project.id}:${project.revision}`;
  const [ignored, setIgnored] = useState<string[]>(() => { try { const saved = JSON.parse(sessionStorage.getItem(ignoredKey) || '[]'); return Array.isArray(saved) ? saved.filter(x => typeof x === 'string' && issues.some(i => i.severity === 'warning' && !isReferenceReminder(i) && issueKey(i) === x)) : []; } catch { return []; } });
  useEffect(() => { try { sessionStorage.setItem(ignoredKey, JSON.stringify(ignored)); } catch { /* Only a display preference; never affects audit/export validity. */ } }, [ignoredKey, ignored]);
  const required = issues.filter(i => i.severity === 'blocker'), metadata = issues.filter(isMetadataIssue), suggestions = issues.filter(i => i.severity === 'warning' && !isReferenceReminder(i) && !isMetadataIssue(i)), refs = issues.filter(isReferenceReminder);
  const metadataLocations = new Set(metadata.map(i => { const loc = detailedIssueLocation(project, i); return `${loc.directionId}/${loc.segmentId}`; })).size;
  const checked = project.audit?.revision === project.revision && !project.stale.length && !dirty;
  const card = (issue: Issue) => <article className="issue" id={`delivery-issue-${issues.indexOf(issue)}`} key={issueKey(issue)} tabIndex={-1}><span className={`tag ${issue.severity === 'blocker' ? 'warning' : ''}`}>{issue.severity === 'blocker' ? '必须修正' : '可选建议'}</span><h3>{issueText(project, issue, issue.message)}</h3><p>{issueText(project, issue, issue.suggestion)}</p><small>{detailedIssueLocation(project, issue).label}</small><div className="button-row"><button onClick={() => onLocate(issue)}>查看对应内容</button>{canRepairIssue(project, issue) && <button disabled={dirty} onClick={() => onRepair(issue)}>只修正这部分并复查</button>}{issue.severity === 'warning' && <button className="text-button" onClick={() => setIgnored(v => [...v, issueKey(issue)])}>暂不采用这条建议</button>}</div></article>;
  return <><div className="panel-heading"><h2>内容检查</h2><span>{checked ? `${required.length}项必须修正 · ${suggestions.length}项可选建议` : '待检查当前内容'}</span></div><p className="quiet-note">{!checked ? '当前版本尚未完成独立内容检查，下面只显示已有基础检查结果，不能视为已经通过。' : required.length ? '先处理必须修正的问题。' : '没有必须修正的问题，可以直接导出。'}可选建议由你决定，不必为了清空列表反复改稿。</p>
    {project.stale.some(s => s !== 'audit') && <p role="status">需先更新：{project.stale.filter(s => s !== 'audit').map(s => ({analysis:'商品卖点',directions:'内容方向',scripts:'脚本',prompts:'提示词'})[s]).join('、')}。请回对应步骤完成更新，再检查当前内容。</p>}
    {required.map(card)}
    {metadata.length > 0 && <details className="advanced metadata-reminders"><summary>资料说明已转为可读文字 · 涉及{metadataLocations}处内容</summary><p>原稿中的内部编号已在页面和复制、导出时转换为资料名称或商品描述；后台核对记录保留，不需要逐段清理代码，也不调用 AI。以下是同类检查记录，合并展示并保留原建议；如涉及表达取舍，可继续按需调整。</p>{metadata.map(issue => <div className="reference-reminder" id={`delivery-issue-${issues.indexOf(issue)}`} key={issueKey(issue)} tabIndex={-1}><div><strong>{detailedIssueLocation(project, issue).label}</strong><p>{issueText(project, issue, issue.message)}</p><p>{issueText(project, issue, issue.suggestion)}</p></div><button onClick={() => onLocate(issue)}>查看对应内容</button></div>)}</details>}
    {suggestions.filter(i => !ignored.includes(issueKey(i))).map(card)}
    {ignored.length > 0 && <details className="advanced"><summary>暂不采用的建议 · {ignored.length}项</summary><p>只收起展示，不改变稿件或安全检查结果；内容更新后重新评估。</p><button onClick={() => setIgnored([])}>重新显示这些建议</button></details>}
    {refs.length > 0 && <details className="advanced reference-reminders"><summary>制作提醒：{refs.length}处镜头可补充精准图片引用</summary><p>旧稿可能只有顶部参考说明，没有逐镜指定。这不是{refs.length}个商品事实错误，也不阻止文字导出。无需重新生成全部视频；只给确实出现商品或人物的镜头勾选对应图片，纯过渡镜头可以不选。</p>{refs.map(issue => <div className="reference-reminder" id={`delivery-issue-${issues.indexOf(issue)}`} tabIndex={-1} key={issueKey(issue)}><span>{detailedIssueLocation(project, issue).label}</span><button onClick={() => onLocate(issue)}>定位并选择参考</button></div>)}</details>}
    {!issues.length && checked && <p>当前检查未发现问题，仍请核对商品真实性和品牌调性；不代表视频或投放效果保证。</p>}
  </>;
}
export function IssueContext({ project, issue, onBack, onRepair, dirty }: { project: Project; issue: Issue; onBack: () => void; onRepair: (issue: Issue) => void; dirty: boolean }) {
  const target = detailedIssueLocation(project, issue), original = issueText(project, issue, target.original);
  const quotes = [...issue.message.matchAll(/[“「]([^”」]{2,100})[”」]/g)].map(m => m[1]), quote = quotes.find(q => original.includes(q));
  const pos = quote ? original.indexOf(quote) : -1;
  return <aside className="issue-context" aria-label="当前问题与修改建议"><strong>问题位置 · {target.label}</strong><p>{issueText(project, issue, issue.message)}</p>{original && <details open><summary>当前原文{pos < 0 ? '（已定位到对应字段）' : ''}</summary><p className="issue-original">{quote && pos >= 0 ? <>{original.slice(0, pos)}<mark>{quote}</mark>{original.slice(pos + quote.length)}</> : original}</p></details>}<p><strong>建议怎么改：</strong>{issueText(project, issue, issue.suggestion)}</p><div className="button-row"><button onClick={onBack}>返回检查清单</button>{canRepairIssue(project, issue) && <button disabled={dirty} onClick={() => onRepair(issue)}>只修正这部分并复查</button>}</div><small>只改这部分的相关文字，并同步必要的台词与说明；商品事实、时间及其他部分保留。修改后仍会复查，不保证所有表达建议都消失。</small></aside>;
}
