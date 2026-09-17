import type { Project, Direction } from './schema.ts';

export function pendingScripts(p: Project): string[] {
  const pending = p.pendingScriptDirectionIds ?? (p.stale.includes('scripts') ? p.directions.map(d => d.id) : []);
  return [...new Set([...pending, ...p.directions.filter(d => !p.scripts.some(s => s.directionId === d.id)).map(d => d.id)])].filter(id => p.directions.some(d => d.id === id));
}
export function refreshScriptStale(p: Project) {
  if (pendingScripts(p).some(id => p.directions.some(d => d.id === id && d.selected))) p.stale = [...new Set([...p.stale, 'scripts' as const])];
  else p.stale = p.stale.filter(s => s !== 'scripts');
}
export function changedDirections(before: Direction[], after: Direction[]) {
  const content = ({ selected, primary, ...d }: Direction) => Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)));
  return after.filter(d => !before.some(old => old.id === d.id && JSON.stringify(content(old)) === JSON.stringify(content(d)))).map(d => d.id);
}
