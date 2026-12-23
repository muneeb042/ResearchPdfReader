import type { AddedPdf, Annotation, Paper } from '../model/types';
import { noteKind } from '../model/types';
import type { PaperText } from '../pdf/text';
import { documentAt, documentsOf } from '../store/documents';

const quote = (s: string) => s.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');

/** Notes as Markdown, in reading order, under the headings of the sections they belong to. */
export function exportMarkdown(input: {
  paper: Paper; workspace: string; annotations: Annotation[]; text: PaperText | null; added?: AddedPdf[];
}): string {
  const documents = documentsOf(input.paper, input.added);
  const p = (page: number) => page - documentAt(documents, page).start + 1;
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
        entries.push({ page: a.page, y: a.quads[0]?.y ?? 0, lines: [quote(a.text), '', `p. ${p(a.page)}${verb}${a.comment ? `: ${a.comment}` : ''}`] });
        break;
      }
      case 'note':
        if (!a.text.trim()) break;
        entries.push({
          page: a.anchor?.page ?? a.page, y: a.anchor?.y ?? a.y,
          lines: [...(a.anchor?.quote ? [quote(a.anchor.quote), ''] : []), `**${noteKind(a.kind).label}** (p. ${p(a.anchor?.page ?? a.page)}): ${a.text.trim()}`],
        });
        break;
      case 'text': if (a.text.trim()) entries.push({ page: a.page, y: a.y, lines: [`${a.text.trim()} (p. ${p(a.page)})`] }); break;
      case 'math': if (a.latex.trim()) entries.push({ page: a.page, y: a.y, lines: ['$$', a.latex.trim(), '$$', '', `p. ${p(a.page)}`] }); break;
      default: drawings++;
    }
  }
  entries.sort((a, b) => a.page - b.page || a.y - b.y);

  let document = null;
  let section = '';
  for (const e of entries) {
    const d = documentAt(documents, e.page);
    if (d !== document) { out.push(d.id === null ? '## Notes' : `## Notes on ${d.title}`, ''); document = d; section = ''; }
    const at = text?.headings.filter((h) => h.page >= d.start).findLast((h) => h.page < e.page || (h.page === e.page && h.y <= e.y + 2))?.title ?? '';
    if (at && at !== section) { out.push(`### ${at}`, ''); section = at; }
    out.push(...e.lines, '');
  }
  if (!entries.length) out.push('No written notes yet.', '');
  if (drawings) out.push(`_${drawings} ${drawings === 1 ? 'drawing or picture is' : 'drawings and pictures are'} in the annotated PDF export._`, '');

  return `${out.join('\n').trimEnd()}\n`;
}
