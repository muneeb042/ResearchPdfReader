import type { PDFDocumentProxy } from './pdfjs';
import { joinLines, type PaperText } from './text';

export interface GuessedMetadata {
  title: string; authors: string[]; year: number | null; doi: string; source: string; keywords: string[];
}

const NAME = /^\p{Lu}[\p{L}.'’-]*(?:\s+(?:\p{Lu}[\p{L}.'’-]*|de|van|von|der|den|di|la|le|bin|al)){1,4}$/u;
const NOT_NAME = /universit|institut|laborator|\blab\b|research|department|school|college|corporation|inc\b|google|microsoft|\bmeta\b|openai|deepmind|\bAI\b|team|abstract|proceedings|conference|arxiv|science|technolog/i;

const splitNames = (s: string) =>
  s.replace(/[\d*†‡§¶∗⋆♯♢,]+(?=\s|,|$)/gu, ',').split(/,|;|\band\b|&|\s{3,}/).map((n) => n.replace(/[\d*†‡§¶∗⋆♯♢]/gu, '').trim()).filter(Boolean);

/** Best guesses from the PDF's own fields and its first page. The reader can correct them. */
export async function guessMetadata(doc: PDFDocumentProxy, paper: PaperText, fileName: string): Promise<GuessedMetadata> {
  const info = await doc.getMetadata().then((m) => m.info as Record<string, unknown>, () => ({}) as Record<string, unknown>);
  const field = (key: string) => (typeof info[key] === 'string' ? (info[key] as string).trim() : '');
  const first = paper.pages[0];
  const head = paper.pages.slice(0, 2).map((p) => p.text).join('\n');

  let title = field('Title');
  if (title.length < 6 || /^(untitled|microsoft word|paper|main|title)|\.(docx?|tex|pdf|dvi)$/i.test(title)) title = '';
  let authors = splitNames(field('Author')).filter((n) => NAME.test(n));

  if (first?.lines.length) {
    const upright = first.lines.filter((l) => l.font !== 'rotated');
    const abstractAt = first.lines.findIndex((l) => /^abstract\b/i.test(first.text.slice(l.start, l.end)));
    const top = upright.filter((l) => l.end - l.start > 3 && (abstractAt < 0 || first.lines.indexOf(l) < abstractAt));
    const largest = Math.max(0, ...top.map((l) => l.size));
    const start = top.findIndex((l) => l.size > largest * 0.97);
    let end = start;
    while (top[end + 1] && Math.abs(top[end + 1]!.size - largest) < largest * 0.05) end++;
    if (start >= 0) {
      const guess = joinLines(top.slice(start, end + 1).map((l) => first.text.slice(l.start, l.end)).join('\n'));
      if (!title && guess.length >= 6 && guess.length < 260) title = guess;
      if (!authors.length) {
        const found: string[] = [];
        for (const l of top.slice(end + 1, end + 9)) {
          const names = splitNames(first.text.slice(l.start, l.end)).filter((n) => NAME.test(n) && !NOT_NAME.test(n));
          if (!names.length && found.length) break;
          found.push(...names);
        }
        authors = [...new Set(found)].slice(0, 30);
      }
    }
  }

  const arxiv = /arXiv:\s*(\d{4}\.\d{4,5})(?:v\d+)?(?:\s*\[[^\]]+\])?\s*(?:\d{1,2}\s+\w{3}\s+((?:19|20)\d{2}))?/i.exec(head);
  const doi = (/\b10\.\d{4,9}\/[^\s"<>]+/.exec(head)?.[0] ?? field('doi')).replace(/[.,;)]+$/, '');
  const created = Number(/^D:(\d{4})/.exec(field('CreationDate'))?.[1]);
  const year = arxiv?.[2] ? Number(arxiv[2]) : arxiv?.[1] ? 2000 + Number(arxiv[1].slice(0, 2)) : created >= 1980 ? created : null;
  const keywords = (field('Keywords') || /\b(?:keywords|index terms)\s*[:—–-]\s*([^\n]+(?:\n[^\n]+)?)/i.exec(head)?.[1] || '')
    .split(/[,;·•]|\s{3,}/).map((k) => k.replace(/\s+/g, ' ').trim()).filter((k) => k.length > 1 && k.length < 50).slice(0, 12);

  return {
    title: title || fileName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || 'Untitled paper',
    authors, year, doi, keywords,
    source: arxiv?.[1] ? `arXiv:${arxiv[1]}` : '',
  };
}
