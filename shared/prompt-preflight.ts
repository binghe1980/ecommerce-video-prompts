import type { Project, VideoPlan } from './schema.ts';

// Narrow, deterministic separation: only a pure, verifiable provenance sentence.
// Never guess which arbitrary prose is expendable or rewrite product claims/speech.
export function prepareGeneratedPrompts(plans: VideoPlan[], project: Project) {
  const next = structuredClone(plans);
  for (const plan of next) for (const s of plan.segments) {
    for (const field of Object.keys(s.modules) as (keyof typeof s.modules)[]) {
      const kept: string[] = [], notes: string[] = [];
      for (const part of s.modules[field].split(/(?<=[。；\n])/)) {
        const m = part.trim().match(/^事实依据(?:为|是|：|:)素材\s*([\w-]+)\s*的(?:清晰|逐字)?转录[：:]\s*(.*?)[。；]?$/);
        if (!m) { kept.push(part); continue; }
        const entries = [...m[2].matchAll(/([\w-]+)\s*[“"]([^”"]+)[”"]/g)];
        const residue = m[2].replace(/([\w-]+)\s*[“"]([^”"]+)[”"]/g, '').replace(/[、，,\s]/g, '');
        const supported = entries.length > 0 && !residue && entries.every(([, id, quote]) => s.intent.claimIds.includes(id) && project.analysis?.claims.some(c => c.id === id && c.status === 'supported' && c.refs.some(r => r.sourceId === m[1] && r.quote === quote)));
        if (!supported) { kept.push(part); continue; }
        notes.push(`资料依据：${entries.map(e => `原文“${e[2]}”`).join('、')}。`);
      }
      if (notes.length && kept.join('').trim()) { s.modules[field] = kept.join(''); s.intent.rationale += `\n${notes.join('\n')}`; }
    }
  }
  return next;
}
