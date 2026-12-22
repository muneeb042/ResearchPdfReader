import type { Annotation } from '../model/types';
import { noteKind } from '../model/types';

const STOP = new Set('the a an of and or to in on for with is are was were be been by as at from that this these those it its their they we our you your which what how why when who does do did can could should would paper section page explain summarize about into than then not no'.split(' '));
const words = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter((w) => !STOP.has(w));

/**
 * Fits a paper into the provider's budget. Short papers go whole. For long ones it keeps the
 * opening pages, the pages the reader is asking about, and those that best match the question,
 * and reports which pages were sent so the reader can be told.
 */
export function choosePages(pages: string[], question: string, mustHave: number[], maxChars: number): { pages: { n: number; text: string }[]; complete: boolean } {
  const all = pages.map((text, i) => ({ n: i + 1, text }));
  if (all.reduce((n, p) => n + p.text.length, 0) <= maxChars) return { pages: all, complete: true };

  const terms = [...new Set(words(question))];
  const counts = pages.map((p) => { const m = new Map<string, number>(); for (const w of words(p)) m.set(w, (m.get(w) ?? 0) + 1); return m; });
  const lengths = counts.map((m) => [...m.values()].reduce((a, b) => a + b, 0));
  const mean = lengths.reduce((a, b) => a + b, 0) / (pages.length || 1) || 1;
  const score = (i: number) => terms.reduce((sum, t) => {
    const tf = counts[i]!.get(t) ?? 0;
    if (!tf) return sum;
    const df = counts.filter((m) => m.has(t)).length;
    return sum + Math.log(1 + (pages.length - df + 0.5) / (df + 0.5)) * ((tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * lengths[i]!) / mean)));
  }, 0);
  const order = [
    ...mustHave.flatMap((n) => [n, n - 1, n + 1]), 1, 2,
    ...all.map((p, i) => ({ n: p.n, s: score(i) })).sort((a, b) => b.s - a.s || a.n - b.n).map((p) => p.n),
  ];
  const chosen = new Set<number>();
  let left = maxChars;
  for (const n of order) {
    const page = all[n - 1];
    if (!page || chosen.has(n) || page.text.length > left) continue;
    chosen.add(n);
    left -= page.text.length;
  }
  return { pages: all.filter((p) => chosen.has(p.n)), complete: false };
}

/** The reader's typed notes and marks as plain text for the assistant. */
export function describeNotes(items: Iterable<Annotation>): string {
  const lines: { page: number; y: number; text: string }[] = [];
  for (const a of items) {
    if (a.type === 'markup') {
      const verb = { highlight: 'Highlighted', underline: 'Underlined', strike: 'Struck through' }[a.kind];
      lines.push({ page: a.page, y: a.quads[0]?.y ?? 0, text: `${verb}: “${a.text}”${a.comment ? `\n  Comment: ${a.comment}` : ''}` });
    } else if (a.type === 'note' && a.text.trim()) {
      lines.push({ page: a.page, y: a.y, text: `${noteKind(a.kind).label}: ${a.text.trim()}${a.anchor?.quote ? `\n  About: “${a.anchor.quote}”` : ''}` });
    } else if (a.type === 'text' && a.text.trim()) lines.push({ page: a.page, y: a.y, text: `Text: ${a.text.trim()}` });
    else if (a.type === 'math' && a.latex.trim()) lines.push({ page: a.page, y: a.y, text: `Formula: $${a.latex.trim()}$` });
  }
  return lines.sort((a, b) => a.page - b.page || a.y - b.y).map((l) => `[p. ${l.page + 1}] ${l.text}`).join('\n');
}
