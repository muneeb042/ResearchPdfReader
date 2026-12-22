import { mkdirSync, writeFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { beforeAll, describe, expect, it } from 'vitest';
import { paperPath, readPaper, samplePaper, toBuffer } from './setup';
import type { Annotation, Paper } from '../src/model/types';
import { openPdf, type PDFDocumentProxy } from '../src/pdf/pdfjs';
import { extractPaperText, rangeQuads, rangeText, type PaperText } from '../src/pdf/text';
import { exportPdf } from '../src/export/pdf';
import { exportMarkdown } from '../src/export/markdown';

const base = { workspaceId: 'w', opacity: 1, createdAt: 1, updatedAt: 1 };
let data: ArrayBuffer, doc: PDFDocumentProxy, text: PaperText, paper: Paper, annotations: Annotation[];

function makeAnnotations(t: PaperText): Annotation[] {
  const p = t.pages[0]!;
  const b = p.blocks.find((x) => p.text.slice(x.start, x.end).length > 150)!;
  const range = { from: { page: 0, index: b.start }, to: { page: 0, index: b.end } };
  const quads = rangeQuads(t, range);
  const wave = Array.from({ length: 40 }, (_, i) => [-120 + i * 2.5, 300 + Math.sin(i / 3) * 14, 0.5]).flat();
  return [
    { ...base, id: 'h', type: 'markup', kind: 'highlight', page: 0, z: 1, color: '#ffe066', quads, text: rangeText(t, range), comment: 'Key claim', opacity: 0.85 },
    { ...base, id: 'i', type: 'ink', page: 0, z: 2, color: '#1f3a5f', points: wave, width: 1.6, marker: false, pressure: false },
    { ...base, id: 'r', type: 'shape', kind: 'rect', page: 1, z: 3, color: '#c0392b', x: 60, y: 90, w: 220, h: 60, width: 1.5, fill: true },
    { ...base, id: 'e', type: 'shape', kind: 'ellipse', page: 1, z: 4, color: '#2f7d4f', x: 330, y: 90, w: 180, h: 60, width: 1.5, fill: false },
    { ...base, id: 'n', type: 'note', kind: 'question', page: 0, z: 5, color: '#e4def5', x: 634, y: quads[0]!.y, w: 190, h: 80,
      text: 'Does $\\frac{\\partial \\mathcal{L}}{\\partial \\theta}$ stay bounded? Compare with $O(n \\log n)$ and the café baseline, then اردو میں نوٹ.',
      anchor: { page: 0, x: quads[0]!.x + quads[0]!.w, y: quads[0]!.y + 5, quote: 'quoted words' } },
    { ...base, id: 't', type: 'text', page: 0, z: 6, color: '#c0392b', x: 60, y: 730, w: 240, h: 20, text: 'A typed remark at the foot of the page', size: 12 },
    { ...base, id: 'm', type: 'math', page: 1, z: 7, color: '#1b1f24', x: 640, y: 200, w: 160, h: 50, latex: '\\mathcal{L} = -\\sum_{i=1}^{N} y_i \\log \\left( \\frac{e^{z_i}}{\\sum_j e^{z_j}} \\right)', size: 14 },
    { ...base, id: 'a', type: 'line', kind: 'arrow', page: 0, z: 8, color: '#1d6fb8', width: 1.4, from: { page: 0, x: 300, y: 600 }, to: { page: 1, x: 100, y: 100 } },
  ];
}

beforeAll(async () => {
  data = await samplePaper(3);
  doc = await openPdf(data);
  text = await extractPaperText(doc);
  paper = { title: 'Sample', authors: ['Ada Example'], year: 2026, doi: '10.1/x', source: '', pages: [1, 2, 3].map(() => ({ w: 612, h: 792 })) } as unknown as Paper;
  annotations = makeAnnotations(text);
});

async function render(pdf: PDFDocumentProxy, n: number, scale = 1.4) {
  const page = await pdf.getPage(n);
  const viewport = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise;
  return { canvas, viewport };
}
const save = (name: string, bytes: Uint8Array) => { if (process.env.KEEP_OUTPUT) { mkdirSync('test-output', { recursive: true }); writeFileSync(`test-output/${name}`, bytes); } };

describe('PDF export', () => {
  it('adds editable annotations with the right kinds and positions', async () => {
    const out = await exportPdf({ data, doc, paper, annotations }, { flatten: false, margins: true });
    save('editable.pdf', out);
    const pdf = await openPdf(toBuffer(out));
    const page = await pdf.getPage(1);
    const kinds = (await page.getAnnotations()).map((a) => a.subtype as string);
    expect(kinds.sort()).toEqual(['FreeText', 'FreeText', 'Highlight', 'Ink', 'Line']);
    const highlight = (await page.getAnnotations()).find((a) => a.subtype === 'Highlight')!;
    const quad = (annotations[0] as Annotation & { type: 'markup' }).quads[0]!;
    expect(highlight.rect[3]).toBeCloseTo(792 - quad.y + 1.5, 0);
    expect(highlight.contentsObj.str).toBe('Key claim');
  });
  it('widens only pages that have margin notes, and keeps the text', async () => {
    const out = await exportPdf({ data, doc, paper, annotations }, { flatten: true, margins: true });
    save('flat.pdf', out);
    const pdf = await openPdf(toBuffer(out));
    const [a, , c] = await Promise.all([1, 2, 3].map(async (n) => (await pdf.getPage(n)).getViewport({ scale: 1 })));
    expect(a!.width).toBeGreaterThan(612 + 190 + 120);
    expect(c!.width).toBe(612);
    expect(await (await pdf.getPage(1)).getAnnotations()).toHaveLength(0);
    const words = (await (await pdf.getPage(1)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ');
    expect(words).toContain('Paragraph 1 of column 1');
    expect(words).toContain('A typed remark');
    // The highlight really colours the passage.
    const { canvas, viewport } = await render(pdf, 1, 2);
    const quad = (annotations[0] as Annotation & { type: 'markup' }).quads[1]!;
    const box = pdf && viewport.viewBox as number[];
    const px = ((quad.x - box[0]!) * 2) | 0, py = ((box[3]! - (792 - quad.y - 1.2)) * 2) | 0;
    const [r, g, b] = canvas.getContext('2d').getImageData(px + 1, py, 1, 1).data;
    expect(r).toBeGreaterThan(220); expect(g).toBeGreaterThan(190); expect(b).toBeLessThan(170);
  });
  it('leaves page sizes alone when margins are off', async () => {
    const pdf = await openPdf(toBuffer(await exportPdf({ data, doc, paper, annotations }, { flatten: true, margins: false })));
    expect((await pdf.getPage(1)).getViewport({ scale: 1 }).width).toBe(612);
  });
});

describe('Markdown export', () => {
  it('groups notes by section with quotes, kinds and pages', () => {
    const md = exportMarkdown({ paper, workspace: 'Main', annotations, text });
    expect(md).toMatch(/^# Sample/);
    expect(md).toContain('### 1 Section Number1');
    expect(md).toContain('p. 1: Key claim');
    expect(md).toMatch(/> quoted words\n\n\*\*Question\*\* \(p\. 1\)/);
    expect(md).toContain('4 handwritten or drawn items are');
  });
});

const real = paperPath('DeepSeek_OCR_paper.pdf');
describe.skipIf(!real)('a real paper', () => {
  it('exports with annotations', async () => {
    const bytes = readPaper(real!);
    const d = await openPdf(bytes);
    const t = await extractPaperText(d);
    const pages = await Promise.all(Array.from({ length: d.numPages }, async (_, i) => { const v = (await d.getPage(i + 1)).getViewport({ scale: 1 }); return { w: v.width, h: v.height }; }));
    const out = await exportPdf({ data: bytes, doc: d, paper: { ...paper, pages }, annotations: makeAnnotations(t) }, { flatten: true, margins: true });
    save('real-flat.pdf', out);
    expect((await openPdf(toBuffer(out))).numPages).toBe(d.numPages);
  });
});
