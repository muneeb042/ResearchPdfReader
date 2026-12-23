import type { Annotation, Paper } from '../model/types';
import { noteKind } from '../model/types';
import type { PaperText } from '../pdf/text';

const quote = (s: string) => s.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');

/** Notes as Markdown, in reading order, under the headings of the sections they belong to. */
export function exportMarkdown(input: {
  paper: Paper; workspace: string; annotations: Annotation[]; text: PaperText | null;
}): string {
  const { paper, annotations, text } = input;
  const out: string[] = [`# ${paper.title}`, ''];
  const facts = [
    paper.authors.length && `**Authors:** ${paper.authors.join(', ')}`,
    paper.year && `**Year:** ${paper.year}`,
    paper.doi && `**DOI:** [${paper.doi}](https://doi.org/${paper.doi})`,
    paper.source && `**Source:** ${paper.source}`,
  ].filter(Boolean);
  if (facts.length) out.push(facts.join('  \n'), '');

  const entries: { page: number; y: number; lines: string[] }[] = [];
  let drawings = 0;
  for (const a of annotations) {
    switch (a.type) {
      case 'markup': {
        const verb = { highlight: '', underline: ' (underlined)', strike: ' (struck through)' }[a.kind];
        entries.push({ page: a.page, y: a.quads[0]?.y ?? 0, lines: [quote(a.text), '', `p. ${a.page + 1}${verb}${a.comment ? `: ${a.comment}` : ''}`] });
        break;
      }
      case 'note':
        if (!a.text.trim()) break;
        entries.push({
          page: a.anchor?.page ?? a.page, y: a.anchor?.y ?? a.y,
          lines: [...(a.anchor?.quote ? [quote(a.anchor.quote), ''] : []), `**${noteKind(a.kind).label}** (p. ${(a.anchor?.page ?? a.page) + 1}): ${a.text.trim()}`],
        });
        break;
      case 'text': if (a.text.trim()) entries.push({ page: a.page, y: a.y, lines: [`${a.text.trim()} (p. ${a.page + 1})`] }); break;
      case 'math': if (a.latex.trim()) entries.push({ page: a.page, y: a.y, lines: ['$$', a.latex.trim(), '$$', '', `p. ${a.page + 1}`] }); break;
      default: drawings++;
    }
  }
  entries.sort((a, b) => a.page - b.page || a.y - b.y);

  if (entries.length) out.push('## Notes', '');
  let section = '';
  for (const e of entries) {
    const at = text?.headings.findLast((h) => h.page < e.page || (h.page === e.page && h.y <= e.y + 2))?.title ?? '';
    if (at && at !== section) { out.push(`### ${at}`, ''); section = at; }
    out.push(...e.lines, '');
  }
  if (!entries.length) out.push('No written notes yet.', '');
  if (drawings) out.push(`_${drawings} handwritten or drawn ${drawings === 1 ? 'item is' : 'items are'} in the annotated PDF export._`, '');

  return `${out.join('\n').trimEnd()}\n`;
}
