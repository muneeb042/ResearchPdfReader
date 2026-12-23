import { shown, useTheme } from '../theme';
import { getStroke } from 'perfect-freehand';
import type { Annotation, InkAnnotation, LineAnnotation, NoteAnnotation, PageRect, Point, Rect } from '../model/types';
import { lineWorld, worldBounds } from '../annotations/geometry';
import { pageNumber, toWorld, type Layout } from './layout';
import { intersects } from './viewport';

const round = (n: number) => Math.round(n * 100) / 100;

/** Outline of a pen stroke, in the item's page space. */
export function inkOutline(a: Pick<InkAnnotation, 'points' | 'width' | 'pressure'>, finished = true): [number, number][] {
  const pts: [number, number, number][] = [];
  for (let i = 0; i < a.points.length; i += 3) pts.push([a.points[i]!, a.points[i + 1]!, a.points[i + 2]!]);
  return getStroke(pts, {
    size: a.width * 1.5,
    thinning: a.pressure ? 0.6 : 0.45,
    smoothing: 0.5,
    streamline: 0.35,
    simulatePressure: !a.pressure,
    last: finished,
  }) as [number, number][];
}

/** Smooth closed path through the outline points, as SVG path data. */
export function outlinePath(outline: [number, number][]): string {
  const first = outline[0];
  if (!first) return '';
  let d = `M ${round(first[0])} ${round(first[1])} Q`;
  outline.forEach(([x0, y0], i) => {
    const [x1, y1] = outline[(i + 1) % outline.length]!;
    d += ` ${round(x0)} ${round(y0)} ${round((x0 + x1) / 2)} ${round((y0 + y1) / 2)}`;
  });
  return `${d} Z`;
}

/** Smooth centre line of a highlighter stroke. */
export function centrePath(points: number[]): string {
  if (points.length < 3) return '';
  let d = `M ${round(points[0]!)} ${round(points[1]!)}`;
  if (points.length === 3) return `${d} L ${round(points[0]! + 0.01)} ${round(points[1]!)}`;
  for (let i = 3; i < points.length - 3; i += 3) {
    const x = points[i]!, y = points[i + 1]!;
    d += ` Q ${round(x)} ${round(y)} ${round((x + points[i + 3]!) / 2)} ${round((y + points[i + 4]!) / 2)}`;
  }
  return `${d} L ${round(points.at(-3)!)} ${round(points.at(-2)!)}`;
}

const paths = new WeakMap<InkAnnotation, Path2D>();
function inkPath(a: InkAnnotation, finished = true): Path2D {
  let path = finished ? paths.get(a) : undefined;
  if (!path) {
    path = new Path2D(a.marker ? centrePath(a.points) : outlinePath(inkOutline(a, finished)));
    if (finished) paths.set(a, path);
  }
  return path;
}

export const arrowHead = (from: Point, to: Point, width: number): [Point, Point] => {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const length = Math.min(5 + width * 3, Math.hypot(to.x - from.x, to.y - from.y) * 0.6);
  const wing = (turn: number) => ({ x: to.x - length * Math.cos(angle + turn), y: to.y - length * Math.sin(angle + turn) });
  return [wing(0.48), wing(-0.48)];
};

function paintInk(ctx: CanvasRenderingContext2D, a: InkAnnotation, layout: Layout, finished = true) {
  const page = layout.byPage.get(a.page);
  if (!page) return;
  ctx.save();
  ctx.translate(page.x, page.y);
  ctx.globalAlpha = a.opacity;
  const path = inkPath(a, finished);
  if (a.marker) {
    ctx.strokeStyle = a.color; ctx.lineWidth = a.width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // On dark pages the finished layer is see-through, and the stroke being drawn has to match it.
    if (!finished && useTheme.getState().dark) ctx.globalAlpha *= 0.36;
    ctx.stroke(path);
  } else {
    ctx.fillStyle = shown(a.color);
    ctx.fill(path);
  }
  ctx.restore();
}

function paintLine(ctx: CanvasRenderingContext2D, a: LineAnnotation, layout: Layout) {
  const l = lineWorld(a, layout);
  if (!l) return;
  ctx.save();
  ctx.globalAlpha = a.opacity; ctx.strokeStyle = shown(a.color); ctx.fillStyle = shown(a.color);
  ctx.lineWidth = a.width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(l.from.x, l.from.y); ctx.lineTo(l.to.x, l.to.y); ctx.stroke();
  if (a.kind === 'arrow') {
    const [p, q] = arrowHead(l.from, l.to, a.width);
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(l.to.x, l.to.y); ctx.lineTo(q.x, q.y); ctx.stroke();
  }
  if (l.stub !== undefined) {
    const end = layout.byPage.has(a.from.page) ? l.to : l.from;
    const other = end === l.to ? l.from : l.to;
    ctx.font = '500 9px "IBM Plex Sans", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = end.x > other.x ? 'left' : 'right';
    ctx.fillText(`p. ${pageNumber(layout, l.stub)}`, end.x + (end.x > other.x ? 5 : -5), end.y);
  }
  ctx.restore();
}

/** Thin line from a note to the spot it is about. */
export function noteLeader(a: NoteAnnotation, layout: Layout): { from: Point; to: Point } | null {
  const anchor = a.anchor && toWorld(layout, a.anchor);
  const box = worldBounds(a, layout);
  if (!anchor || !box) return null;
  const inside = anchor.x > box.x && anchor.x < box.x + box.w && anchor.y > box.y && anchor.y < box.y + box.h;
  if (inside) return null;
  const from = {
    x: anchor.x < box.x ? box.x : anchor.x > box.x + box.w ? box.x + box.w : Math.min(Math.max(anchor.x, box.x + 8), box.x + box.w - 8),
    y: anchor.x >= box.x && anchor.x <= box.x + box.w ? (anchor.y < box.y ? box.y : box.y + box.h) : box.y + Math.min(11, box.h / 2),
  };
  return { from, to: anchor };
}

const markupLine = (kind: 'underline' | 'strike', q: Rect) => (kind === 'underline' ? q.y + q.h * 0.95 : q.y + q.h * 0.56);

/** Highlights and highlighter pen. The canvas is blended with the page, so text stays readable. */
export function paintMarks(ctx: CanvasRenderingContext2D, items: Iterable<Annotation>, layout: Layout, seen: Rect) {
  for (const a of sorted(items)) {
    if (a.type === 'ink' && a.marker) {
      const b = worldBounds(a, layout);
      if (b && intersects(b, seen)) paintInk(ctx, a, layout);
    } else if (a.type === 'markup' && a.kind === 'highlight') {
      ctx.fillStyle = a.color; ctx.globalAlpha = a.opacity;
      eachQuad(a.quads, layout, seen, (q) => ctx.fillRect(q.x - 0.5, q.y, q.w + 1, q.h));
      ctx.globalAlpha = 1;
    }
  }
}

/** Pen strokes, shapes, arrows, underlines and note leaders. */
export function paintInks(ctx: CanvasRenderingContext2D, items: Iterable<Annotation>, layout: Layout, seen: Rect) {
  for (const a of sorted(items)) {
    switch (a.type) {
      case 'ink': {
        const b = a.marker ? null : worldBounds(a, layout);
        if (b && intersects(b, seen)) paintInk(ctx, a, layout);
        break;
      }
      case 'line': paintLine(ctx, a, layout); break;
      case 'shape': {
        const b = worldBounds(a, layout);
        if (!b || !intersects({ x: b.x - a.width, y: b.y - a.width, w: b.w + 2 * a.width, h: b.h + 2 * a.width }, seen)) break;
        ctx.save();
        ctx.beginPath();
        if (a.kind === 'rect') ctx.roundRect(b.x, b.y, b.w, b.h, Math.min(2, b.w / 2, b.h / 2));
        else ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
        if (a.fill) { ctx.globalAlpha = a.opacity * 0.16; ctx.fillStyle = shown(a.color); ctx.fill(); }
        ctx.globalAlpha = a.opacity; ctx.strokeStyle = shown(a.color); ctx.lineWidth = a.width; ctx.stroke();
        ctx.restore();
        break;
      }
      case 'markup': {
        if (a.kind !== 'highlight') {
          const kind = a.kind;
          ctx.globalAlpha = a.opacity; ctx.strokeStyle = shown(a.color);
          eachQuad(a.quads, layout, seen, (q) => {
            ctx.lineWidth = Math.max(0.9, q.h * 0.075);
            const y = markupLine(kind, q);
            ctx.beginPath(); ctx.moveTo(q.x, y); ctx.lineTo(q.x + q.w, y); ctx.stroke();
          });
          ctx.globalAlpha = 1;
        }
        if (a.comment) {
          const last = a.quads.at(-1);
          if (last) eachQuad([last], layout, seen, (q) => {
            ctx.fillStyle = shown('#1f3a5f');
            ctx.beginPath(); ctx.arc(q.x + q.w + 3, q.y + 1.5, 2.2, 0, Math.PI * 2); ctx.fill();
          });
        }
        break;
      }
      case 'note': {
        const l = noteLeader(a, layout);
        if (!l) break;
        ctx.save();
        ctx.strokeStyle = ctx.fillStyle = shown('#1f3a5f'); ctx.globalAlpha = 0.6; ctx.lineWidth = 0.7;
        ctx.setLineDash([2.4, 2]);
        ctx.beginPath(); ctx.moveTo(l.from.x, l.from.y); ctx.lineTo(l.to.x, l.to.y); ctx.stroke();
        ctx.beginPath(); ctx.arc(l.to.x, l.to.y, 1.8, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }
  }
}

export function eachQuad(quads: PageRect[], layout: Layout, seen: Rect, draw: (world: Rect) => void) {
  for (const q of quads) {
    const p = layout.byPage.get(q.page);
    if (!p) continue;
    const world = { x: p.x + q.x, y: p.y + q.y, w: q.w, h: q.h };
    if (intersects(world, seen)) draw(world);
  }
}

const sorted = (items: Iterable<Annotation>) => [...items].sort((a, b) => a.z - b.z);

export const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
export type Handle = (typeof HANDLES)[number];

export const handlePoint = (r: Rect, h: Handle): Point => ({
  x: h.includes('w') ? r.x : h.includes('e') ? r.x + r.w : r.x + r.w / 2,
  y: h.includes('n') ? r.y : h.includes('s') ? r.y + r.h : r.y + r.h / 2,
});

export { paintInk, paintLine };
