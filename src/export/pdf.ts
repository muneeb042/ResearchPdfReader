import {
  beginText, clip, concatTransformationMatrix, drawObject, endPath, endText, fill, lineTo, moveTo, PDFDocument, popGraphicsState, pushGraphicsState,
  rectangle, setDashPattern, setFillingRgbColor, setFontAndSize, setGraphicsState, setLineCap, setLineJoin, setLineWidth,
  setStrokingRgbColor, setTextMatrix, showText, StandardFonts, stroke, PDFString, PDFHexString,
  type PDFFont, type PDFImage, type PDFOperator, type PDFRef,
} from '@cantoo/pdf-lib';
import type { Annotation, Id, Paper, PageRect, Point, Rect, Size } from '../model/types';
import { noteKind } from '../model/types';
import type { PDFPageProxy } from '../pdf/pdfjs';
import type { CanvasDocument } from '../store/documents';
import { inkRect, lineWorld } from '../annotations/geometry';
import { arrowHead, centrePath, inkOutline, noteLeader, outlinePath } from '../canvas/paint';
import { pageNumber, union, type Layout, type PlacedGroup } from '../canvas/layout';
import { pathOperators } from './svgPath';
import { layoutRich, type TextTools } from './richLayout';

export interface PdfExportOptions {
  /** Burn annotations into the page instead of adding them as editable PDF annotations. */
  flatten: boolean;
  /** Widen pages so notes beside them are included. */
  margins: boolean;
  /** Pages to drop from the copy, by index. */
  leaveOut?: readonly number[];
}

export interface PdfExportSource {
  paper: Pick<Paper, 'pages'>;
  annotations: Annotation[];
  /** The paper's own file. */
  data: ArrayBuffer;
  /** Pages as PDF.js reads them, counted from 1 through every PDF on the canvas. */
  doc: { getPage(number: number): Promise<PDFPageProxy> };
  /** Other PDFs on the canvas. Their pages follow the paper's. */
  added?: (Pick<CanvasDocument, 'title' | 'start'> & { pages: Size[]; data: ArrayBuffer })[];
  /** Pictures by the id of their file. */
  pictures?: ReadonlyMap<Id, { type: string; data: ArrayBuffer }>;
}

type Matrix = [number, number, number, number, number, number];

const invert = ([a, b, c, d, e, f]: Matrix): Matrix => {
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
};
const apply = (m: Matrix, p: Point): Point => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
const mapRect = (m: Matrix, r: Rect): Rect => union([[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]
  .map(([x, y]) => ({ ...apply(m, { x: x!, y: y! }), w: 0, h: 0 })))!;
const rgb = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/** Drawing for one item: operators in page space (y down) plus the resources they use. */
interface Drawing { ops: PDFOperator[]; box: Rect; fonts: Map<string, PDFRef>; states: Map<string, Record<string, string | number>>; images: Map<string, PDFRef> }

class Drafter {
  private characters: Set<number>;
  private embedded = new Map<Id, PDFImage | null>();
  constructor(private pdf: PDFDocument, private font: PDFFont, private bold: PDFFont, private math: typeof import('./math'), private pictures: PdfExportSource['pictures']) {
    this.characters = new Set(font.getCharacterSet());
  }

  start(box: Rect): Drawing { return { ops: [], box, fonts: new Map(), states: new Map(), images: new Map() }; }

  private state(d: Drawing, opacity: number, multiply = false): PDFOperator {
    const key = `G${Math.round(opacity * 100)}${multiply ? 'M' : ''}`;
    d.states.set(key, { Type: 'ExtGState', ca: opacity, CA: opacity, ...(multiply ? { BM: 'Multiply' } : {}) });
    return setGraphicsState(key);
  }

  path(d: Drawing, data: string, style: { fill?: string; stroke?: string; width?: number; opacity: number; multiply?: boolean }) {
    d.ops.push(pushGraphicsState(), this.state(d, style.opacity, style.multiply));
    if (style.fill) d.ops.push(setFillingRgbColor(...rgb(style.fill)), ...pathOperators(data), fill());
    if (style.stroke) {
      d.ops.push(setStrokingRgbColor(...rgb(style.stroke)), setLineWidth(style.width ?? 1), setLineCap(1), setLineJoin(1), ...pathOperators(data), stroke());
    }
    d.ops.push(popGraphicsState());
  }

  line(d: Drawing, points: Point[], color: string, width: number, opacity: number, dash?: number[]) {
    d.ops.push(pushGraphicsState(), this.state(d, opacity), setStrokingRgbColor(...rgb(color)), setLineWidth(width), setLineCap(1), setLineJoin(1));
    if (dash) d.ops.push(setDashPattern(dash, 0));
    points.forEach((p, i) => d.ops.push(i ? lineTo(p.x, p.y) : moveTo(p.x, p.y)));
    d.ops.push(stroke(), popGraphicsState());
  }

  private tools(size: number): TextTools {
    return {
      plain: (text) => [...text].every((c) => this.characters.has(c.codePointAt(0)!)),
      width: (text, plain) => (plain ? this.font.widthOfTextAtSize(text, size) : measureRaster(text, size)),
      math: (latex, display) => this.math.mathBox(latex, size * 1.1, display),
    };
  }

  /** Lays out text with formulas and returns the height it took. */
  async rich(d: Drawing, text: string, at: Point, width: number, size: number, color: string): Promise<number> {
    const { pieces, height } = layoutRich(text, width, size, this.tools(size));
    for (const p of pieces) {
      const x = at.x + p.x, y = at.y + p.baseline;
      if (p.kind === 'math') d.ops.push(pushGraphicsState(), setFillingRgbColor(...rgb(color)), ...p.box.ops(x, y), popGraphicsState());
      else if (p.plain) this.text(d, p.text, x, y, size, color);
      else await this.raster(d, p.text, x, y, p.width, size, color);
    }
    return height;
  }

  text(d: Drawing, text: string, x: number, baseline: number, size: number, color: string, bold = false) {
    const font = bold ? this.bold : this.font;
    const name = bold ? 'Fb' : 'Fr';
    d.fonts.set(name, font.ref);
    d.ops.push(beginText(), setFillingRgbColor(...rgb(color)), setFontAndSize(name, size), setTextMatrix(1, 0, 0, -1, x, baseline), showText(font.encodeText(text)), endText());
  }

  /** Scripts the PDF's built-in fonts lack are drawn with this device's fonts, as a sharp image. */
  private async raster(d: Drawing, text: string, x: number, baseline: number, width: number, size: number, color: string) {
    const scale = 5;
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil((width + 2) * scale); canvas.height = Math.ceil(size * 1.9 * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(scale, scale);
    ctx.font = `${size}px "IBM Plex Sans", sans-serif`; ctx.fillStyle = color; ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, 1, size * 1.3);
    const image = await this.pdf.embedPng(canvas.toDataURL('image/png'));
    const name = `Im${d.images.size}`;
    d.images.set(name, image.ref);
    const w = canvas.width / scale, h = canvas.height / scale;
    d.ops.push(pushGraphicsState(), concatTransformationMatrix(w, 0, 0, -h, x - 1, baseline - size * 1.3 + h), drawObject(name), popGraphicsState());
  }

  async picture(d: Drawing, asset: Id, r: Rect, opacity: number): Promise<boolean> {
    let image = this.embedded.get(asset);
    if (image === undefined) {
      const file = this.pictures?.get(asset);
      image = !file ? null : file.type === 'image/jpeg' ? await this.pdf.embedJpg(file.data) : await this.pdf.embedPng(file.data);
      this.embedded.set(asset, image);
    }
    if (!image) return false;
    const name = `Im${d.images.size}`;
    d.images.set(name, image.ref);
    d.ops.push(pushGraphicsState(), this.state(d, opacity), concatTransformationMatrix(r.w, 0, 0, -r.h, r.x, r.y + r.h), drawObject(name), popGraphicsState());
    return true;
  }

  /** Wraps a drawing in a form whose matrix maps page space to the PDF's own coordinates. */
  form(d: Drawing, matrix: Matrix): PDFRef {
    const { context } = this.pdf;
    const { x, y, w, h } = d.box;
    return context.register(context.formXObject(d.ops, {
      BBox: context.obj([x, y, x + w, y + h]), Matrix: context.obj(matrix),
      Resources: context.obj({
        Font: Object.fromEntries(d.fonts), ExtGState: Object.fromEntries([...d.states].map(([k, v]) => [k, context.obj(v)])), XObject: Object.fromEntries(d.images),
      }),
    }));
  }
}

function measureRaster(text: string, size: number): number {
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = `${size}px "IBM Plex Sans", sans-serif`;
  return ctx.measureText(text).width;
}

const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
const ellipsePath = (r: Rect) => {
  const k = 0.5523, rx = r.w / 2, ry = r.h / 2, cx = r.x + rx, cy = r.y + ry;
  return `M ${cx + rx} ${cy} C ${cx + rx} ${cy + k * ry} ${cx + k * rx} ${cy + ry} ${cx} ${cy + ry} C ${cx - k * rx} ${cy + ry} ${cx - rx} ${cy + k * ry} ${cx - rx} ${cy} C ${cx - rx} ${cy - k * ry} ${cx - k * rx} ${cy - ry} ${cx} ${cy - ry} C ${cx + k * rx} ${cy - ry} ${cx + rx} ${cy - k * ry} ${cx + rx} ${cy} Z`;
};
const rectPath = (r: Rect) => `M ${r.x} ${r.y} L ${r.x + r.w} ${r.y} L ${r.x + r.w} ${r.y + r.h} L ${r.x} ${r.y + r.h} Z`;

/** Layout of one page with its corner at the origin, so world space equals page space. */
function pageLayout(size: Size, page: number, groups: PlacedGroup[]): Layout {
  const placed = { page, x: 0, y: 0, ...size };
  return { mode: 'single', placed: [placed], byPage: new Map([[page, placed]]), bounds: placed, order: [page], groups };
}
const group = (start: number, count: number): PlacedGroup => ({ id: null, start, count, order: [], shown: start, place: 'right', by: { x: 0, y: 0 }, rect: null });

/** Draws one item on one page. Null when nothing of it is on that page. */
async function draw(a: Annotation, page: number, layout: Layout, t: Drafter): Promise<Drawing | null> {
  switch (a.type) {
    case 'ink': {
      if (a.page !== page) return null;
      const d = t.start(grow(inkRect(a), a.width + 1));
      if (a.marker) t.path(d, centrePath(a.points), { stroke: a.color, width: a.width, opacity: a.opacity, multiply: true });
      else t.path(d, outlinePath(inkOutline(a)), { fill: a.color, opacity: a.opacity });
      return d;
    }
    case 'markup': {
      const quads = a.quads.filter((q) => q.page === page);
      const box = union(quads);
      if (!box) return null;
      const d = t.start(grow(box, 1.5));
      for (const q of quads) {
        if (a.kind === 'highlight') t.path(d, rectPath({ ...q, x: q.x - 0.5, w: q.w + 1 }), { fill: a.color, opacity: a.opacity, multiply: true });
        else {
          const y = a.kind === 'underline' ? q.y + q.h * 0.95 : q.y + q.h * 0.56;
          t.line(d, [{ x: q.x, y }, { x: q.x + q.w, y }], a.color, Math.max(0.9, q.h * 0.075), a.opacity);
        }
      }
      return d;
    }
    case 'shape': {
      if (a.page !== page) return null;
      const d = t.start(grow(a, a.width + 1));
      const path = a.kind === 'rect' ? rectPath(a) : ellipsePath(a);
      if (a.fill) t.path(d, path, { fill: a.color, opacity: a.opacity * 0.16 });
      t.path(d, path, { stroke: a.color, width: a.width, opacity: a.opacity });
      return d;
    }
    case 'line': {
      const l = lineWorld(a, layout);
      if (!l) return null;
      const label = l.stub === undefined ? 0 : 34;
      const box = union([{ ...l.from, w: 0, h: 0 }, { ...l.to, w: 0, h: 0 }])!;
      const d = t.start(grow(box, 8 + a.width * 3 + label));
      t.line(d, [l.from, l.to], a.color, a.width, a.opacity);
      if (a.kind === 'arrow') { const [p, q] = arrowHead(l.from, l.to, a.width); t.line(d, [p, l.to, q], a.color, a.width, a.opacity); }
      if (l.stub !== undefined) {
        const end = layout.byPage.has(a.from.page) ? l.to : l.from;
        const other = end === l.to ? l.from : l.to;
        t.text(d, `p. ${pageNumber(layout, l.stub)}`, end.x + (end.x > other.x ? 5 : -26), end.y + 3, 9, a.color);
      }
      return d;
    }
    case 'note': {
      if (a.page !== page) return null;
      const padding = 10;
      // Lay out first, since the box grows to fit the text.
      const d = t.start(a);
      const height = await t.rich(d, a.text, { x: a.x + padding, y: a.y + 22 }, a.w - padding * 2, 11.5, '#22262b');
      const box: Rect = { x: a.x, y: a.y, w: a.w, h: Math.max(a.h, height + 31) };
      const body = d.ops;
      d.ops = [];
      const leader = noteLeader(a, layout);
      if (leader) t.line(d, [leader.from, leader.to], '#1f3a5f', 0.7, 0.6, [2.4, 2]);
      t.path(d, rectPath(box), { fill: a.color, opacity: 1 });
      t.path(d, rectPath(box), { stroke: '#c9c5b4', width: 0.5, opacity: 1 });
      t.text(d, noteKind(a.kind).label, a.x + padding, a.y + 15, 8.5, '#5b5f66', true);
      d.ops.push(...body);
      d.box = grow(leader ? union([box, { ...leader.to, w: 0, h: 0 }])! : box, 1);
      return d;
    }
    case 'text': {
      if (a.page !== page || !a.text.trim()) return null;
      const d = t.start(a);
      const height = await t.rich(d, a.text, { x: a.x + 2, y: a.y + 1 }, a.w - 4, a.size, a.color);
      d.box = grow({ ...a, h: Math.max(a.h, height + 4) }, 1);
      return d;
    }
    case 'math': {
      if (a.page !== page || !a.latex.trim()) return null;
      const d = t.start(a);
      const height = await t.rich(d, `$$${a.latex}$$`, { x: a.x, y: a.y }, Math.max(a.w, 1), a.size, a.color);
      d.box = grow({ ...a, w: Math.max(a.w, 40) + a.size * 4, h: Math.max(a.h, height) }, 2);
      return d;
    }
    case 'image': {
      if (a.page !== page) return null;
      const d = t.start({ x: a.x, y: a.y, w: a.w, h: a.h });
      return (await t.picture(d, a.asset, a, a.opacity)) ? d : null;
    }
  }
}

const NAMES: Record<Annotation['type'], string> = { ink: 'Ink', markup: 'Highlight', shape: 'Square', line: 'Line', note: 'FreeText', text: 'FreeText', math: 'Stamp', image: 'Stamp' };

const pdfDate = (time: number) => `D:${new Date(time).toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`;

/**
 * Builds an annotated copy. The stored PDF is only read; pages keep their original content,
 * and annotations go on top as vectors.
 */
export async function exportPdf(source: PdfExportSource, options: PdfExportOptions): Promise<Uint8Array> {
  const read = async (data: ArrayBuffer, name: string) => {
    try { return await PDFDocument.load(data.slice(0), { updateMetadata: false }); } catch {
      throw new Error(`${name} is protected or uses a format that can’t be written to, so an annotated copy can’t be made. Markdown export still works.`);
    }
  };
  const pdf = await read(source.data, 'This PDF');
  const { context } = pdf;
  const t = new Drafter(pdf, await pdf.embedFont(StandardFonts.Helvetica), await pdf.embedFont(StandardFonts.HelveticaBold), await import('./math'), source.pictures);
  const items = [...source.annotations].sort((a, b) => layer(a) - layer(b) || a.z - b.z);

  const leaveOut = new Set(options.leaveOut);
  const own = source.paper.pages.length;
  const groups = [group(0, own)];
  const targets = source.paper.pages.flatMap((size, page) => (leaveOut.has(page) ? [] : [{ page, size, target: pdf.getPage(page) }]));
  for (const it of source.added ?? []) {
    groups.push(group(it.start, it.pages.length));
    const kept = it.pages.flatMap((size, i) => (leaveOut.has(it.start + i) ? [] : [{ i, size }]));
    if (!kept.length) continue;
    const copies = await pdf.copyPages(await read(it.data, `“${it.title}”`), kept.map((k) => k.i));
    kept.forEach(({ i, size }, k) => targets.push({ page: it.start + i, size, target: pdf.addPage(copies[k]!) }));
  }
  for (const { page, size: pageSize, target } of targets) {
    const mine = items.filter((a) => (a.type === 'markup' ? a.quads.some((q) => q.page === page) : a.type === 'line' ? a.from.page === page || a.to.page === page : a.page === page));
    if (!mine.length) continue;
    const layout = pageLayout(pageSize, page, groups);
    const size: Rect = { x: 0, y: 0, ...pageSize };
    const toPdf = invert((await source.doc.getPage(page + 1)).getViewport({ scale: 1 }).transform as Matrix);
    const forms: { a: Annotation; d: Drawing; ref: PDFRef }[] = [];
    for (const a of mine) {
      const d = await draw(a, page, layout, t);
      if (d) forms.push({ a, d, ref: t.form(d, toPdf) });
    }
    if (!forms.length) continue;

    const original = mapRect(toPdf, size);
    if (options.margins) {
      const all = union([size, ...forms.map((f) => f.d.box)])!;
      const spills = all.x < -1 || all.y < -1 || all.x + all.w > size.w + 1 || all.y + all.h > size.h + 1;
      if (spills) {
        const wide = mapRect(toPdf, grow(all, 14));
        target.setMediaBox(wide.x, wide.y, wide.w, wide.h);
        target.setCropBox(wide.x, wide.y, wide.w, wide.h);
        // Content the publisher had cropped away must stay hidden on the larger page.
        const begin = context.register(context.contentStream([pushGraphicsState(), rectangle(original.x, original.y, original.w, original.h), clip(), endPath()]));
        target.node.normalize();
        target.node.wrapContentStreams(begin, context.getPopGraphicsStateContentStream());
      }
    }

    if (options.flatten) {
      target.node.normalize();
      target.node.wrapContentStreams(context.getPushGraphicsStateContentStream(), context.getPopGraphicsStateContentStream());
      const ops: PDFOperator[] = [];
      for (const f of forms) ops.push(pushGraphicsState(), drawObject(target.node.newXObject('Note', f.ref)), popGraphicsState());
      target.node.addContentStream(context.register(context.contentStream(ops)));
    } else {
      for (const f of forms) target.node.addAnnot(context.register(context.obj(annotationDict(f.a, f.d, f.ref, page, toPdf, context))));
    }
  }
  // Last page first, so the ones still to go keep their numbers.
  for (const page of [...leaveOut].filter((p) => p < own).sort((a, b) => b - a)) pdf.removePage(page);
  return pdf.save();
}

/** Same stacking as on screen: marks under everything, handwriting on top. */
const layer = (a: Annotation) => (a.type === 'markup' || (a.type === 'ink' && a.marker) ? 0 : a.type === 'image' ? 0.5 : a.type === 'note' || a.type === 'text' || a.type === 'math' ? 1 : 2);

function annotationDict(a: Annotation, d: Drawing, ref: PDFRef, page: number, toPdf: Matrix, context: PDFDocument['context']) {
  const r = mapRect(toPdf, d.box);
  const flat = (points: Point[]) => points.flatMap((p) => { const q = apply(toPdf, p); return [q.x, q.y]; });
  const text = (s: string) => PDFHexString.fromText(s);
  const contents = a.type === 'markup' ? a.comment : a.type === 'note' || a.type === 'text' ? a.text : a.type === 'math' ? a.latex : a.type === 'image' ? a.name : '';
  const common = {
    Type: 'Annot', Subtype: NAMES[a.type], Rect: context.obj([r.x, r.y, r.x + r.w, r.y + r.h]), F: 4,
    C: context.obj(rgb(a.color)), CA: a.opacity, NM: PDFString.of(a.id), M: PDFString.of(pdfDate(a.updatedAt)),
    Contents: text(contents), AP: context.obj({ N: ref }),
  };
  switch (a.type) {
    case 'markup': {
      const corners = (q: PageRect) => flat([{ x: q.x, y: q.y }, { x: q.x + q.w, y: q.y }, { x: q.x, y: q.y + q.h }, { x: q.x + q.w, y: q.y + q.h }]);
      return { ...common, Subtype: { highlight: 'Highlight', underline: 'Underline', strike: 'StrikeOut' }[a.kind], QuadPoints: context.obj(a.quads.filter((q) => q.page === page).flatMap(corners)) };
    }
    case 'ink': {
      const points: Point[] = [];
      for (let i = 0; i < a.points.length; i += 3) points.push({ x: a.points[i]!, y: a.points[i + 1]! });
      return { ...common, InkList: context.obj([context.obj(flat(points))]), BS: context.obj({ W: a.width }) };
    }
    case 'shape': return { ...common, Subtype: a.kind === 'rect' ? 'Square' : 'Circle', BS: context.obj({ W: a.width }) };
    case 'line': return { ...common, L: context.obj(flat([a.from, a.to].map((p) => (p.page === page ? p : { x: d.box.x + d.box.w - 8, y: d.box.y + d.box.h / 2 })))), LE: context.obj(['None', a.kind === 'arrow' ? 'OpenArrow' : 'None']), BS: context.obj({ W: a.width }) };
    case 'note': case 'text': return { ...common, C: undefined, DA: PDFString.of(`${a.type === 'text' ? rgb(a.color).map((n) => n.toFixed(3)).join(' ') : '0.13 0.15 0.17'} rg /Helv ${a.type === 'text' ? a.size : 11.5} Tf`) };
    default: return common;
  }
}
