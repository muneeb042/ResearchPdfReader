import type { PageRect, PagePoint, Rect } from '../model/types';
import type { PDFDocumentProxy } from './pdfjs';

/**
 * Text geometry for a page. PDFs store positioned glyph runs, not words or paragraphs, so
 * this rebuilds lines, paragraphs and headings. Selection, snapping, search and the AI
 * context all work from it.
 */
export interface TextLine extends Rect {
  start: number;
  /** Exclusive; the character at `end` is the line break. */
  end: number;
  size: number;
  font: string;
}

export interface TextBlock { start: number; end: number; firstLine: number; lastLine: number }

export interface PageText {
  page: number;
  /** Characters in reading order. Every line ends in "\n". */
  text: string;
  /** Left and right edge of each character. */
  x0: Float32Array;
  x1: Float32Array;
  lineOf: Uint32Array;
  lines: TextLine[];
  blocks: TextBlock[];
}

export interface TextPosition { page: number; index: number }
export interface TextRange { from: TextPosition; to: TextPosition }
export type Granularity = 'text' | 'sentence' | 'paragraph' | 'section';

interface RawItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  fontName: string;
  hasEOL: boolean;
}

export interface TextSource {
  items: unknown[];
  styles: Record<string, { ascent?: number; descent?: number; fontFamily?: string }>;
}

const multiply = (m: number[], n: number[]) => [
  m[0]! * n[0]! + m[2]! * n[1]!, m[1]! * n[0]! + m[3]! * n[1]!,
  m[0]! * n[2]! + m[2]! * n[3]!, m[1]! * n[2]! + m[3]! * n[3]!,
  m[0]! * n[4]! + m[2]! * n[5]! + m[4]!, m[1]! * n[4]! + m[3]! * n[5]! + m[5]!,
];

/** Rough advance widths (per em) used to place characters inside a run of known width. */
function advance(ch: string): number {
  if (/[iljI.,;:'|!ftr()[\]]/.test(ch)) return 0.31;
  if (ch === ' ') return 0.25;
  if (/[mwMW@%]/.test(ch)) return 0.82;
  if (/[A-Z]/.test(ch)) return 0.67;
  return 0.5;
}

export function buildPageText(page: number, source: TextSource, viewportTransform: number[]): PageText {
  let text = '';
  const x0: number[] = [];
  const x1: number[] = [];
  const lineOf: number[] = [];
  const lines: TextLine[] = [];
  let line: TextLine | null = null;
  let baseline = 0;
  let sizeChars = new Map<string, number>();

  const push = (ch: string, a: number, b: number) => {
    text += ch; x0.push(a); x1.push(b); lineOf.push(lines.length);
  };
  const closeLine = () => {
    if (!line) return;
    while (text.length > line.start && text.at(-1) === ' ') {
      text = text.slice(0, -1); x0.pop(); x1.pop(); lineOf.pop();
    }
    line.end = text.length;
    if (line.end > line.start) {
      let most = -1;
      for (const [key, count] of sizeChars) {
        if (count > most) { most = count; const cut = key.indexOf('|'); line.size = Number(key.slice(0, cut)); line.font = key.slice(cut + 1); }
      }
      push('\n', line.x + line.w, line.x + line.w);
      lines.push(line);
    }
    line = null;
    sizeChars = new Map();
  };

  for (const entry of source.items) {
    const item = entry as RawItem;
    if (typeof item.str !== 'string') continue;
    const m = multiply(viewportTransform, item.transform);
    const size = Math.hypot(m[2]!, m[3]!) || item.height;
    const upright = Math.abs(m[1]!) < 0.05 * Math.abs(m[0]!) && m[0]! > 0;
    if (!item.str.trim() && !line) continue;
    if (!upright) {
      // Rotated runs (the arXiv stamp, axis labels) become lines of their own.
      if (!item.str.trim()) continue;
      closeLine();
      const dx = Math.sign(Math.round(m[0]! * 100)) * item.width;
      const dy = Math.sign(Math.round(m[1]! * 100)) * item.width;
      const x = Math.min(m[4]!, m[4]! + dx, m[4]! - (dy ? size * 0.8 : 0));
      const y = Math.min(m[5]!, m[5]! + dy);
      line = { start: text.length, end: 0, x, y, w: Math.abs(dx) || size, h: Math.abs(dy) || size, size, font: 'rotated' };
      for (const ch of item.str) for (const unit of ch.split('')) push(unit, x, x + line.w);
      sizeChars.set(`${size.toFixed(1)}|rotated`, 1);
      closeLine();
      continue;
    }

    const style = source.styles[item.fontName];
    const ascent = clampMetric(style?.ascent, 0.6, 1, 0.8);
    const descent = clampMetric(style?.descent === undefined ? undefined : -style.descent, 0.12, 0.35, 0.22);
    const x = m[4]!, y = m[5]!, w = item.width;
    const top = y - ascent * size, bottom = y + descent * size;

    if (line) {
      const overlap = Math.min(line.y + line.h, bottom) - Math.max(line.y, top);
      const gap = x - (line.x + line.w);
      const reach = Math.max(size, line.size);
      const sameLine = overlap > 0.35 * Math.min(size, line.h) && gap > -1.2 * reach && gap < 2.4 * reach;
      if (!sameLine) closeLine();
    }
    if (!line) {
      if (!item.str.trim()) continue;
      line = { start: text.length, end: 0, x, y: top, w: 0, h: bottom - top, size, font: item.fontName };
      baseline = y;
    } else {
      const gap = x - (line.x + line.w);
      if (gap > 0.16 * size && text.at(-1) !== ' ' && !item.str.startsWith(' ')) push(' ', line.x + line.w, x);
      // Superscripts and inline fractions widen the box a little, never a whole line.
      if (Math.abs(y - baseline) < 0.6 * size) {
        const y0 = Math.min(line.y, top), y1 = Math.max(line.y + line.h, bottom);
        if (y1 - y0 < 1.7 * Math.max(size, line.size)) { line.y = y0; line.h = y1 - y0; }
      }
    }

    const total = [...item.str].reduce((sum, ch) => sum + advance(ch), 0) || 1;
    let cursor = x;
    for (const ch of item.str) {
      const step = (advance(ch) / total) * w;
      const units = ch.split('');
      units.forEach((unit, i) => push(unit, cursor + (step * i) / units.length, cursor + (step * (i + 1)) / units.length));
      cursor += step;
    }
    if (item.str.trim()) {
      line.w = Math.max(line.w, x + w - line.x);
      const key = `${size.toFixed(1)}|${item.fontName}`;
      sizeChars.set(key, (sizeChars.get(key) ?? 0) + item.str.length);
    }
    if (item.hasEOL) closeLine();
  }
  closeLine();

  return {
    page, text, lines,
    x0: Float32Array.from(x0), x1: Float32Array.from(x1), lineOf: Uint32Array.from(lineOf),
    blocks: groupBlocks(text, lines),
  };
}

function clampMetric(value: number | undefined, min: number, max: number, fallback: number) {
  if (value === undefined || !Number.isFinite(value) || value === 0) return fallback;
  return Math.min(max, Math.max(min, value));
}

function groupBlocks(text: string, lines: TextLine[]): TextBlock[] {
  const blocks: TextBlock[] = [];
  let first = 0;
  const flush = (last: number) => {
    blocks.push({ start: lines[first]!.start, end: lines[last]!.end, firstLine: first, lastLine: last });
    first = last + 1;
  };
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1]!, b = lines[i]!;
    const lead = b.y - a.y;
    const sameSize = Math.abs(a.size - b.size) < 0.08 * Math.max(a.size, b.size);
    const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const stacked = lead > 0.4 * a.h && lead < 1.75 * Math.max(a.size, b.size) && overlapX > 0;
    // The widest line of the block so far tells where the column ends.
    let left = Infinity, right = -Infinity;
    for (let k = first; k < i; k++) { left = Math.min(left, lines[k]!.x); right = Math.max(right, lines[k]!.x + lines[k]!.w); }
    const endsSentence = /[.!?:]["')\]]?$/.test(text.slice(a.start, a.end));
    const endsShort = a.x + a.w < right - 2.5 * a.size;
    const indented = b.x > left + 0.8 * b.size && b.x < left + 4 * b.size && i - first > 0;
    let join = false;
    if (sameSize && a.font !== 'rotated' && b.font !== 'rotated') {
      if (stacked) {
        const headingBreak = a.font !== b.font && i - first <= 2 && isHeadingText(text.slice(lines[first]!.start, a.end));
        const bullet = /^[•◦▪‣–]\s/.test(text.slice(b.start, b.start + 2));
        join = !headingBreak && !bullet && !(endsShort && endsSentence) && !(indented && (endsSentence || endsShort));
      } else {
        // A paragraph that runs over into the next column.
        const continues = /^[a-z(]/.test(text.slice(b.start, b.start + 1));
        join = continues && !endsSentence && lead < 0 && b.x > a.x + a.w * 0.5 && !endsShort;
      }
    }
    if (!join) flush(i - 1);
  }
  if (lines.length) flush(lines.length - 1);
  return blocks;
}

const NUMBERED = /^(?:(\d{1,2}(?:\.\d{1,2}){0,3})|([A-Z](?:\.\d{1,2}){0,3})|([IVX]{1,5}))\.?\s+[A-Z][\p{L}-]/u;
const KNOWN = /^(abstract|introduction|related works?|background|preliminaries|methods?|methodology|approach|experiments?|evaluation|results?|discussion|limitations?|conclusions?|conclusion and future work|future work|acknowledge?ments?|references|bibliography|appendix|appendices|supplementary material)\b[\s\w&]{0,24}$/i;
const isHeadingText = (s: string) => s.length < 120 && (NUMBERED.test(s) || KNOWN.test(s.trim()));

export interface Heading { title: string; level: number; page: number; index: number; y: number }

export interface PaperText {
  pages: PageText[];
  bodySize: number;
  headings: Heading[];
}

export function analysePaper(pages: PageText[]): PaperText {
  const sizes = new Map<string, number>();
  const fonts = new Map<string, number>();
  for (const p of pages) for (const l of p.lines) {
    const n = l.end - l.start;
    sizes.set(l.size.toFixed(1), (sizes.get(l.size.toFixed(1)) ?? 0) + n);
    fonts.set(l.font, (fonts.get(l.font) ?? 0) + n);
  }
  const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1])[0]?.[0];
  const bodySize = Number(top(sizes) ?? 10);
  const bodyFont = top(fonts) ?? '';
  const headings: Heading[] = [];
  const titleSize = pages[0] ? Math.max(0, ...pages[0].lines.filter((l) => l.font !== 'rotated').map((l) => l.size)) : 0;

  for (const p of pages) {
   if (/^\s*(?:table of )?contents\n/im.test(p.text.slice(0, 400))) continue;
   for (const block of p.blocks) {
    const first = p.lines[block.firstLine]!;
    if (first.font === 'rotated' || block.lastLine - block.firstLine > 2) continue;
    if (p.page === 0 && first.size >= titleSize - 0.2 && first.size > bodySize * 1.2) continue;
    const title = p.text.slice(block.start, block.end).replace(/\s+/g, ' ').trim();
    if (title.length < 3 || title.length > 120 || /[.,;]$/.test(title)) continue;
    const numbered = NUMBERED.exec(title);
    const known = KNOWN.test(title);
    const larger = first.size > bodySize * 1.08;
    const distinct = first.font !== bodyFont && first.size >= bodySize * 0.95;
    if (!(numbered || known) || !(larger || distinct)) continue;
    const number = numbered?.[1] ?? numbered?.[2];
    if (number && parseInt(number, 10) > 25) continue;
    headings.push({ title, level: number ? number.split('.').length : 1, page: p.page, index: block.start, y: first.y });
   }
  }
  return { pages, bodySize, headings };
}

export async function extractPaperText(doc: PDFDocumentProxy, signal?: AbortSignal, onPage?: (page: PageText) => void, limit = Infinity): Promise<PaperText> {
  const pages: PageText[] = [];
  for (let i = 0; i < Math.min(limit, doc.numPages); i++) {
    signal?.throwIfAborted();
    const page = await doc.getPage(i + 1);
    const content = await page.getTextContent();
    const text = buildPageText(i, content as unknown as TextSource, page.getViewport({ scale: 1 }).transform as number[]);
    pages.push(text);
    onPage?.(text);
  }
  return analysePaper(pages);
}

/** The same text with its pages counted from another index, for a PDF further along the canvas. */
export function shiftText(paper: PaperText, start: number): PaperText {
  const pages: PageText[] = [];
  paper.pages.forEach((p) => { pages[p.page + start] = { ...p, page: p.page + start }; });
  return { ...paper, pages, headings: paper.headings.map((h) => ({ ...h, page: h.page + start })) };
}

export function joinTexts(texts: PaperText[]): PaperText {
  const pages: PageText[] = [];
  for (const t of texts) t.pages.forEach((p) => { pages[p.page] = p; });
  return { bodySize: texts[0]?.bodySize ?? 10, pages, headings: texts.flatMap((t) => t.headings) };
}

// ---------------------------------------------------------------------------------------
// Selection

/** Finds the caret position nearest a point. With `strict`, only points on text count. */
export function hitText(page: PageText, p: { x: number; y: number }, strict: boolean): number | null {
  let best = -1;
  let bestScore = Infinity;
  page.lines.forEach((l, i) => {
    const dx = Math.max(l.x - p.x, 0, p.x - l.x - l.w);
    const dy = Math.max(l.y - p.y, 0, p.y - l.y - l.h);
    if (strict && (dx > 3 || dy > 1.5)) return;
    const score = dy * 3 + dx;
    if (score < bestScore) { bestScore = score; best = i; }
  });
  if (best < 0) return null;
  const l = page.lines[best]!;
  if (l.font === 'rotated') return strict ? l.start : null;
  for (let i = l.start; i < l.end; i++) if (p.x < (page.x0[i]! + page.x1[i]!) / 2) return i;
  return l.end;
}

export function orderRange(a: TextPosition, b: TextPosition): TextRange {
  return a.page < b.page || (a.page === b.page && a.index <= b.index) ? { from: a, to: b } : { from: b, to: a };
}

const spansIn = (paper: PaperText, range: TextRange) => {
  const spans: { page: PageText; start: number; end: number }[] = [];
  for (let n = range.from.page; n <= range.to.page; n++) {
    const page = paper.pages[n];
    if (!page) continue;
    const start = n === range.from.page ? range.from.index : 0;
    const end = n === range.to.page ? range.to.index : page.text.length;
    if (end > start) spans.push({ page, start, end });
  }
  return spans;
};

/** One rectangle per line of the range. */
export function rangeQuads(paper: PaperText, range: TextRange): PageRect[] {
  const quads: PageRect[] = [];
  for (const { page, start, end } of spansIn(paper, range)) {
    for (const l of page.lines) {
      const a = Math.max(start, l.start), b = Math.min(end, l.end);
      if (b <= a) continue;
      const x = page.x0[a]!, right = page.x1[b - 1]!;
      if (right - x < 0.5) continue;
      const quad = { page: page.page, x, y: l.y, w: right - x, h: l.h };
      // Tightly set lines overlap a little; meet halfway so colour isn't laid down twice.
      const above = quads.at(-1);
      if (above && above.page === quad.page && above.y < quad.y && above.y + above.h > quad.y && above.x < right && above.x + above.w > x) {
        const middle = (above.y + above.h + quad.y) / 2;
        above.h = middle - above.y;
        quad.h -= middle - quad.y;
        quad.y = middle;
      }
      quads.push(quad);
    }
  }
  return quads;
}

/** Reads a range as prose: joins lines, undoes hyphenation, keeps paragraph breaks. */
export function rangeText(paper: PaperText, range: TextRange): string {
  const parts: string[] = [];
  for (const { page, start, end } of spansIn(paper, range)) {
    for (const block of page.blocks) {
      const a = Math.max(start, block.start), b = Math.min(end, block.end);
      if (b > a) parts.push(joinLines(page.text.slice(a, b)));
    }
  }
  return parts.filter(Boolean).join('\n\n');
}

export const joinLines = (s: string) =>
  s.replace(/(\p{Ll})-\n(\p{Ll})/gu, '$1$2').replace(/\s*\n\s*/g, ' ').replace(/ {2,}/g, ' ').trim();

export const pageProse = (page: PageText) =>
  page.blocks.map((b) => joinLines(page.text.slice(b.start, b.end))).filter(Boolean).join('\n\n');

const ABBREVIATION = /(?:\b(?:et al|etc|e\.g|i\.e|cf|vs|Fig|Figs|Eq|Eqs|Sec|Secs|Tab|Ref|Refs|No|Dr|Prof|resp|approx|w\.r\.t|a\.k\.a)|\b[A-Z])\.$/;

/** Character ranges of the sentences in a block of text. */
export function sentencesIn(text: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let start = 0;
  const boundary = /[.!?]["'”’)\]]*(?=\s+["'“‘([]?[\p{Lu}\d])/gu;
  for (let m = boundary.exec(text); m; m = boundary.exec(text)) {
    const end = m.index + m[0].length;
    if (text[m.index] === '.' && ABBREVIATION.test(text.slice(Math.max(0, m.index - 12), m.index + 1))) continue;
    out.push({ start, end });
    start = end;
    while (/\s/.test(text[start] ?? '')) start++;
  }
  if (start < text.length) out.push({ start, end: text.length });
  return out;
}

const wordAt = (text: string, index: number) => {
  const isWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}_’'-]/u.test(c);
  let a = Math.min(index, text.length - 1);
  if (!isWord(text[a]) && isWord(text[a - 1])) a--;
  let b = a;
  while (isWord(text[a - 1])) a--;
  while (isWord(text[b])) b++;
  return { start: a, end: Math.max(b, a + 1) };
};

/** Grows a range so both ends fall on the edges of the chosen unit. */
export function expandRange(paper: PaperText, range: TextRange, unit: Granularity | 'word', firstPage = 0): TextRange {
  if (unit === 'text') return range;
  if (unit === 'section') {
    const before = (h: Heading, p: TextPosition) => h.page < p.page || (h.page === p.page && h.index <= p.index);
    const at = paper.headings.findLastIndex((h) => before(h, range.from));
    const startHeading = paper.headings[at];
    const next = paper.headings.find((h, i) =>
      i > at && !before(h, range.to) && h.level <= (startHeading?.level ?? Infinity));
    const last = paper.pages.at(-1);
    return {
      from: startHeading ? { page: startHeading.page, index: startHeading.index } : { page: firstPage, index: 0 },
      to: next ? { page: next.page, index: next.index } : { page: last?.page ?? 0, index: last?.text.length ?? 0 },
    };
  }
  const edge = (pos: TextPosition, side: 'start' | 'end'): TextPosition => {
    const page = paper.pages[pos.page];
    if (!page) return pos;
    const index = side === 'end' ? Math.max(0, pos.index - 1) : pos.index;
    if (unit === 'word') return { page: pos.page, index: wordAt(page.text, index)[side] };
    const block = page.blocks.find((b) => index >= b.start && index <= b.end);
    if (!block) return pos;
    if (unit === 'paragraph') return { page: pos.page, index: block[side] };
    const local = index - block.start;
    const sentences = sentencesIn(page.text.slice(block.start, block.end));
    const hit = sentences.find((s) => local < s.end) ?? sentences.at(-1);
    return hit ? { page: pos.page, index: block.start + hit[side] } : pos;
  };
  const empty = range.from.page === range.to.page && range.from.index === range.to.index;
  const from = edge(range.from, 'start');
  return { from, to: edge(empty ? { ...range.to, index: range.to.index + 1 } : range.to, 'end') };
}

/** Text whose centre lies inside a rectangle, for margin notes. */
export function textInRect(page: PageText, r: Rect): string {
  const out: string[] = [];
  for (const l of page.lines) {
    const cy = l.y + l.h / 2;
    if (cy < r.y || cy > r.y + r.h) continue;
    let run = '';
    for (let i = l.start; i < l.end; i++) {
      const cx = (page.x0[i]! + page.x1[i]!) / 2;
      if (cx >= r.x && cx <= r.x + r.w) run += page.text[i];
    }
    if (run.trim()) out.push(run.trim());
  }
  return joinLines(out.join('\n'));
}

// ---------------------------------------------------------------------------------------
// Search

/** Folds case, ligatures, quotes, line breaks and hyphenation, keeping an index map back. */
function fold(text: string): { text: string; map: number[] } {
  let out = '';
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '-' && text[i + 1] === '\n' && /\p{Ll}/u.test(text[i - 1] ?? '')) { i++; continue; }
    if (/\s/.test(c)) {
      if (out && out.at(-1) !== ' ') { out += ' '; map.push(i); }
      continue;
    }
    const plain = c.normalize('NFKC').toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[‐-―−]/g, '-');
    for (const unit of plain) { out += unit; for (let k = 0; k < unit.length; k++) map.push(i); }
  }
  return { text: out, map };
}

export function findInPage(page: PageText, query: string, limit = 500): TextRange[] {
  const needle = fold(query).text.trim();
  if (!needle) return [];
  const hay = fold(page.text);
  const hits: TextRange[] = [];
  for (let at = hay.text.indexOf(needle); at >= 0 && hits.length < limit; at = hay.text.indexOf(needle, at + needle.length)) {
    hits.push({
      from: { page: page.page, index: hay.map[at]! },
      to: { page: page.page, index: hay.map[at + needle.length - 1]! + 1 },
    });
  }
  return hits;
}

export type { PagePoint };
