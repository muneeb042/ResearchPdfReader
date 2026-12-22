import {
  concatTransformationMatrix, fill, popGraphicsState, pushGraphicsState, rectangle, type PDFOperator,
} from '@cantoo/pdf-lib';
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';
import { pathOperators } from './svgPath';

/** A formula as PDF outlines. Metrics are for the given size; the baseline is at y = 0. */
export interface MathBox { width: number; ascent: number; descent: number; ops(x: number, baseline: number): PDFOperator[] }

type Node = ReturnType<ReturnType<typeof liteAdaptor>['node']>;

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const page = mathjax.document('', {
  InputJax: new TeX({ packages: AllPackages.filter((p) => p !== 'bussproofs' && p !== 'require' && p !== 'autoload'), formatError: (_: unknown, error: Error) => { throw error; } }),
  OutputJax: new SVG({ fontCache: 'none' }),
});

/** Typesets LaTeX as vector shapes. Null when the LaTeX has an error. */
export function mathBox(latex: string, size: number, display: boolean): MathBox | null {
  let svg: Node | undefined;
  try {
    svg = (page.convert(latex, { display }) as { children: unknown[] }).children.find((c) => adaptor.kind(c as Node) === 'svg') as Node | undefined;
  } catch { return null; }
  if (!svg) return null;
  const box = (adaptor.getAttribute(svg, 'viewBox') ?? '').split(/\s+/).map(Number);
  if (box.length !== 4 || box.some(Number.isNaN)) return null;
  const [minX, minY, w, h] = box as [number, number, number, number];
  const k = size / 1000;
  const root = svg;
  return {
    width: w * k, ascent: -minY * k, descent: (h + minY) * k,
    ops: (x, baseline) => [
      pushGraphicsState(), concatTransformationMatrix(k, 0, 0, k, x - minX * k, baseline),
      ...adaptor.childNodes(root as never).flatMap((c) => walk(c as Node)), popGraphicsState(),
    ],
  };
}

function walk(node: Node): PDFOperator[] {
  const kind = adaptor.kind(node);
  const attr = (name: string) => adaptor.getAttribute(node, name) as string | undefined;
  const number = (name: string) => Number.parseFloat(attr(name) ?? '0') || 0;
  let inner: PDFOperator[];
  if (kind === 'path') { const d = attr('d'); inner = d ? [...pathOperators(d), fill()] : []; }
  else if (kind === 'rect') inner = number('width') && number('height') && !(attr('data-background')) ? [rectangle(number('x'), number('y'), number('width'), number('height')), fill()] : [];
  else if (kind === 'g' || kind === 'svg' || kind === 'a') inner = (adaptor.childNodes(node as never) as Node[]).flatMap(walk);
  else return [];
  if (!inner.length) return [];
  const matrices = transforms(attr('transform'));
  if (kind === 'svg') {
    // Stretched delimiters are nested drawings with their own coordinate box.
    const view = (attr('viewBox') ?? '').split(/\s+/).map(Number);
    const w = number('width'), h = number('height');
    if (view.length === 4 && w && h) {
      const sx = w / view[2]!, sy = h / view[3]!;
      matrices.push([sx, 0, 0, sy, number('x') - view[0]! * sx, number('y') - view[1]! * sy]);
    }
  }
  if (!matrices.length) return inner;
  return [pushGraphicsState(), ...matrices.map((m) => concatTransformationMatrix(...m)), ...inner, popGraphicsState()];
}

type Matrix = [number, number, number, number, number, number];
function transforms(value: string | undefined): Matrix[] {
  return [...(value ?? '').matchAll(/(translate|scale|matrix|rotate)\(([^)]*)\)/g)].map(([, kind, args]): Matrix => {
    const n = args!.split(/[\s,]+/).filter(Boolean).map(Number);
    if (kind === 'translate') return [1, 0, 0, 1, n[0]!, n[1] ?? 0];
    if (kind === 'scale') return [n[0]!, 0, 0, n[1] ?? n[0]!, 0, 0];
    if (kind === 'rotate') { const r = (n[0]! * Math.PI) / 180; return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]; }
    return n as Matrix;
  });
}
