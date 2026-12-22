import { beforeAll, describe, expect, it } from 'vitest';
import { samplePaper, paperPath, readPaper } from './setup';
import { openPdf } from '../src/pdf/pdfjs';
import { expandRange, extractPaperText, findInPage, hitText, rangeQuads, rangeText, sentencesIn, type PaperText } from '../src/pdf/text';
import { guessMetadata } from '../src/pdf/metadata';

let paper: PaperText;
beforeAll(async () => { paper = await extractPaperText(await openPdf(await samplePaper())); });

const at = (page: number, needle: string) => ({ page, index: paper.pages[page]!.text.indexOf(needle) });

describe('page text', () => {
  it('reads columns in order and joins hyphenated words', () => {
    const p = paper.pages[1]!;
    const block = p.blocks.find((b) => p.text.slice(b.start).startsWith('Paragraph 1 of column 1'))!;
    const text = rangeText(paper, { from: { page: 1, index: block.start }, to: { page: 1, index: block.end } });
    expect(text).toContain('with compression of visual tokens');
    expect(text.endsWith('closes the paragraph.')).toBe(true);
    expect(text).not.toContain('column 2');
  });
  it('snaps a click to the word, sentence, paragraph and section', () => {
    const caret = { ...at(1, 'visual tokens'), };
    const get = (unit: 'word' | 'sentence' | 'paragraph' | 'section') => rangeText(paper, expandRange(paper, { from: caret, to: caret }, unit));
    expect(get('word')).toBe('visual');
    expect(get('sentence')).toMatch(/^Paragraph 1 of column 1.*earlier work\.$/);
    expect(get('paragraph')).toMatch(/closes the paragraph\.$/);
    expect(get('section')).toMatch(/^2 Section Number2/);
    expect(get('section')).toContain('Paragraph 3 of column 2 on page 2');
    expect(get('section')).not.toContain('page 3');
  });
  it('gives one box per line, inside the page', () => {
    const p = paper.pages[0]!;
    const b = p.blocks.find((x) => p.text.slice(x.start).startsWith('Paragraph 1'))!;
    const quads = rangeQuads(paper, { from: { page: 0, index: b.start }, to: { page: 0, index: b.end } });
    expect(quads).toHaveLength(4);
    for (const q of quads) { expect(q.x).toBeGreaterThan(50); expect(q.x + q.w).toBeLessThan(320); expect(q.h).toBeGreaterThan(8); expect(q.h).toBeLessThan(14); }
  });
  it('spans pages', () => {
    const range = { from: at(0, 'third one'), to: at(1, 'pression') };
    const quads = rangeQuads(paper, range);
    expect(new Set(quads.map((q) => q.page))).toEqual(new Set([0, 1]));
  });
  it('finds phrases across line breaks', () => {
    const hits = findInPage(paper.pages[2]!, 'compression of VISUAL');
    expect(hits).toHaveLength(6);
    expect(rangeText(paper, hits[0]!)).toBe('compression of visual');
  });
  it('only reports text hits on text when strict', () => {
    const l = paper.pages[0]!.lines[3]!;
    expect(hitText(paper.pages[0]!, { x: l.x + 20, y: l.y + 4 }, true)).not.toBeNull();
    expect(hitText(paper.pages[0]!, { x: 5, y: 5 }, true)).toBeNull();
  });
  it('does not end sentences at abbreviations', () => {
    expect(sentencesIn('As Smith et al. Show in Fig. 3, it works. Next one.')).toHaveLength(2);
  });
  it('finds headings and metadata', async () => {
    expect(paper.headings.map((h) => h.title)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `${n} Section Number${n}`));
    const meta = await guessMetadata(await openPdf(await samplePaper()), paper, 'x.pdf');
    expect(meta).toMatchObject({ title: 'A Sample Paper on Token Pruning', authors: ['Ada Example', 'Ben Sample'] });
  });
});

const real = paperPath('tracemonkey.pdf');
describe.skipIf(!real)('a real two-column paper', () => {
  it('keeps headings, title and authors', async () => {
    const doc = await openPdf(readPaper(real!));
    const text = await extractPaperText(doc);
    const meta = await guessMetadata(doc, text, 'tracemonkey.pdf');
    expect(meta.title).toBe('Trace-based Just-in-Time Type Specialization for Dynamic Languages');
    expect(meta.authors).toContain('Brendan Eich');
    expect(text.headings.map((h) => h.title)).toEqual(expect.arrayContaining(['1. Introduction', '4. Nested Trace Tree Formation', '7. Evaluation', 'References']));
  });
});
