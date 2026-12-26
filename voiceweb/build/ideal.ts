// Renders content/VOICECOIN.md (the ideal) into HTML at build time, verbatim.
// The file is tiny and has a fixed shape, so a 30-line renderer beats a
// markdown dependency: "# title", a "**lead**" line, "N. **head** text" items,
// and "---" between the Chinese and the English half.

import { escapeHtml } from '../src/html.ts';

export interface IdealPart {
  lang: 'zh' | 'en';
  title: string;
  lead: string;
  items: { head: string; text: string }[];
}

export function parseIdeal(md: string): IdealPart[] {
  const halves = md.split(/^---\s*$/m);
  if (halves.length !== 2) throw new Error('VOICECOIN.md: expected exactly one --- separator');
  return halves.map((half, i) => {
    const lines = half.split('\n').map((l) => l.trim()).filter(Boolean);
    const title = lines.find((l) => l.startsWith('# '))?.slice(2) ?? '';
    const lead = lines.find((l) => /^\*\*.+\*\*$/.test(l))?.slice(2, -2) ?? '';
    const items = lines
      .map((l) => /^\d+\.\s+\*\*(.+?)\*\*\s*(.*)$/.exec(l))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => ({ head: m[1], text: m[2] }));
    if (!title || !lead || items.length === 0) throw new Error(`VOICECOIN.md: half ${i} is malformed`);
    return { lang: i === 0 ? 'zh' : 'en', title, lead, items };
  });
}

export function renderIdeal(md: string): string {
  return parseIdeal(md)
    .map(
      (p) => `<div class="${p.lang}" lang="${p.lang === 'zh' ? 'zh-CN' : 'en'}">
  <h2>${escapeHtml(p.title)}</h2>
  <p class="lead">${escapeHtml(p.lead)}</p>
  <ol class="ideal">
${p.items.map((it) => `    <li><strong>${escapeHtml(it.head)}</strong> ${escapeHtml(it.text)}</li>`).join('\n')}
  </ol>
</div>`,
    )
    .join('\n');
}
