import type { Issue, Project } from './schema.ts';
import { inspect } from './content.ts';
import { detailedIssueLocation, stableIssue } from './repair.ts';

export const isReferenceReminder = (issue: Issue) => issue.severity === 'warning' && /^第\d+镜尚未指定参考对象$/.test(issue.message);
export const issueKey = (issue: Issue) => JSON.stringify([issue.path, issue.message, issue.suggestion, issue.severity]);
export function deliveryIssues(project: Project) {
  // Old reference warnings are recalculated against the current shot, not hidden wholesale.
  const current = inspect(project);
  const audited = project.audit?.revision === project.revision ? project.audit.issues.filter(i => !isReferenceReminder(i)) : [];
  return [...current, ...audited].map(i => stableIssue(i, project)).filter((i, n, all) => all.findIndex(x => issueKey(x) === issueKey(i)) === n);
}
export function scopedRepairTarget(project: Project, issueIndex: number) {
  const issue = project.audit?.issues[issueIndex];
  if (!Number.isInteger(issueIndex) || !issue || project.audit?.revision !== project.revision || project.stale.length || isReferenceReminder(issue)) throw new Error('请先检查当前内容，再选择要修正的问题。');
  const target = detailedIssueLocation(project, issue);
  if (!target.directionId || !target.segmentId || !project.directions.some(d => d.id === target.directionId && d.selected) || !project.plans.find(p => p.directionId === target.directionId)?.segments.some(s => s.id === target.segmentId)) throw new Error('这条涉及整体内容，请使用整体核对或手动确认。');
  return { directionId: target.directionId, segmentId: target.segmentId, issue };
}
