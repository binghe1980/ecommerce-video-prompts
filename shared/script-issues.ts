import type { Project, Issue } from './schema.ts';
import { stableIssue } from './repair.ts';
import { usableClaims } from './selling-points.ts';

export function currentScriptIssues(project: Project) {
  const usable = new Set(usableClaims(project).map(c => c.id));
  return (project.scriptAudit?.revision === project.revision ? project.scriptAudit.issues : []).filter(i => {
    const id = i.path.match(/^claim:([\w-]+)$/)?.[1];
    // Drop only the exact obsolete local source warning, not model findings.
    return !(id && usable.has(id) && i.severity === 'warning' && i.message === '来源片段并不在已读取资料中' && i.suggestion === '本次暂不使用；如需使用，请补充真实原文。');
  });
}
export function scriptIssueLocation(project: Project, issue: Issue) {
  const path = stableIssue(issue, { ...project, plans: project.scripts as Project['plans'] }).path;
  const claim = path.match(/claim:([\w-]+)/)?.[1];
  if (claim || /^(analysis|facet:|sources|assets|brief)/.test(path)) return { index: -1, step: 1, elementId: claim ? `selling-claim-${claim}` : 'selling-overview', label: '商品卖点与依据' };
  const directionId = path.match(/(?:plan:|direction:)([\w-]+)/)?.[1];
  const title = project.directions.find(d => d.id === directionId)?.title;
  if (path.startsWith('direction') || !directionId) return { index: -1, step: 2, elementId: title ? `direction-${directionId}` : 'direction-overview', label: title ? `「${title}」的方向设置` : '方向与选用设置' };
  const index = project.scripts.findIndex(p => p.directionId === directionId), plan = project.scripts[index];
  const segmentId = path.match(/segment:([\w-]+)/)?.[1];
  const segmentIndex = plan?.segments.findIndex(s => s.id === segmentId) ?? -1;
  return { index, step: 3, elementId: segmentIndex >= 0 ? `script-segment-${directionId}-${segmentId}` : 'script-overview', label: title ? `「${title}」${segmentIndex >= 0 ? ` · 第 ${segmentIndex + 1} 段` : ''}` : '脚本内容' };
}
