import type { Annotation, BoxAnnotation, InkAnnotation, LineAnnotation, PagePoint, Point, Rect } from '../model/types';
import { nearestPage, toPage, toWorld, union, type Layout } from '../canvas/layout';

export const isBox = (a: Annotation): a is BoxAnnotation =>
  a.type === 'shape' || a.type === 'note' || a.type === 'text' || a.type === 'math' || a.type === 'image';

/** Everything but text markup, which belongs to the words under it. */
export const isMovable = (a: Annotation) => a.type !== 'markup';

const inkBounds = new WeakMap<InkAnnotation, Rect>();

export function inkRect(a: InkAnnotation): Rect {
  let r = inkBounds.get(a);
  if (!r) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < a.points.length; i += 3) {
      const x = a.points[i]!, y = a.points[i + 1]!;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    const pad = a.width / 2;
    r = { x: x0 - pad, y: y0 - pad, w: x1 - x0 + a.width, h: y1 - y0 + a.width };
    inkBounds.set(a, r);
  }
  return r;
}

export interface VisibleLine { from: Point; to: Point; /** Page number to print when the other end is on a hidden page. */ stub?: number }

/** A line in world space. In single-page view the end on a hidden page becomes a short stub. */
export function lineWorld(a: LineAnnotation, layout: Layout): VisibleLine | null {
  const from = toWorld(layout, a.from), to = toWorld(layout, a.to);
  if (from && to) return { from, to };
  const seen = from ?? to;
  if (!seen) return null;
  const hidden = from ? a.to : a.from;
  const page = layout.byPage.get((from ? a.from : a.to).page)!;
  const side = seen.x < page.x + page.w / 2 ? -1 : 1;
  const edge = { x: side < 0 ? Math.min(page.x, seen.x) - 40 : Math.max(page.x + page.w, seen.x) + 40, y: seen.y };
  return from ? { from: seen, to: edge, stub: hidden.page } : { from: edge, to: seen, stub: hidden.page };
}

/** Bounds in world space, or null when the item's page is not on the canvas. */
export function worldBounds(a: Annotation, layout: Layout): Rect | null {
  if (a.type === 'markup') {
    return union(a.quads.flatMap((q) => {
      const p = layout.byPage.get(q.page);
      return p ? [{ x: p.x + q.x, y: p.y + q.y, w: q.w, h: q.h }] : [];
    }));
  }
  if (a.type === 'line') {
    const l = lineWorld(a, layout);
    return l && {
      x: Math.min(l.from.x, l.to.x), y: Math.min(l.from.y, l.to.y),
      w: Math.abs(l.from.x - l.to.x), h: Math.abs(l.from.y - l.to.y),
    };
  }
  const page = layout.byPage.get(a.page);
  if (!page) return null;
  const r = a.type === 'ink' ? inkRect(a) : a;
  return { x: page.x + r.x, y: page.y + r.y, w: r.w, h: r.h };
}

export function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

const contains = (r: Rect, p: Point, pad = 0) =>
  p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;

/** True when a world point touches the item, within `slop` world units. */
export function hits(a: Annotation, layout: Layout, p: Point, slop: number): boolean {
  if (a.type === 'line') {
    const l = lineWorld(a, layout);
    return !!l && segmentDistance(p, l.from, l.to) <= slop + a.width / 2;
  }
  if (a.type === 'markup') {
    return a.quads.some((q) => {
      const page = layout.byPage.get(q.page);
      return !!page && contains({ x: page.x + q.x, y: page.y + q.y, w: q.w, h: q.h }, p);
    });
  }
  const bounds = worldBounds(a, layout);
  if (!bounds || !contains(bounds, p, slop)) return false;
  if (a.type === 'ink') {
    const page = layout.byPage.get(a.page)!;
    const local = { x: p.x - page.x, y: p.y - page.y };
    const reach = slop + a.width / 2;
    const pts = a.points;
    if (pts.length === 3) return Math.hypot(local.x - pts[0]!, local.y - pts[1]!) <= reach;
    for (let i = 3; i < pts.length; i += 3) {
      if (segmentDistance(local, { x: pts[i - 3]!, y: pts[i - 2]! }, { x: pts[i]!, y: pts[i + 1]! }) <= reach) return true;
    }
    return false;
  }
  if (a.type === 'shape' && !a.fill) {
    const reach = slop + a.width / 2;
    if (a.kind === 'rect') {
      return !contains({ x: bounds.x + reach, y: bounds.y + reach, w: bounds.w - 2 * reach, h: bounds.h - 2 * reach }, p)
        || bounds.w < reach * 4 || bounds.h < reach * 4;
    }
    const rx = bounds.w / 2 || 1, ry = bounds.h / 2 || 1;
    const d = Math.hypot((p.x - bounds.x - rx) / rx, (p.y - bounds.y - ry) / ry);
    return Math.abs(d - 1) * Math.min(rx, ry) <= reach;
  }
  return true;
}

/** Top-most item at a point. Markup sits under everything else, and pictures under what is written on them. */
export function topHit(items: Iterable<Annotation>, layout: Layout, p: Point, slop: number): Annotation | null {
  let best: Annotation | null = null;
  const rank = (a: Annotation) => (a.type === 'markup' ? 0 : a.type === 'image' ? 0.5 : a.type === 'ink' && a.marker ? 1 : 2) * 1e15 + a.z;
  for (const a of items) if ((!best || rank(a) > rank(best)) && hits(a, layout, p, slop)) best = a;
  return best;
}

const shiftEnd = <T extends PagePoint>(p: T, dx: number, dy: number): T => ({ ...p, x: p.x + dx, y: p.y + dy });

export function translate<T extends Annotation>(a: T, dx: number, dy: number): T {
  if (a.type === 'ink') {
    const points = a.points.slice();
    for (let i = 0; i < points.length; i += 3) { points[i]! += dx; points[i + 1]! += dy; }
    return { ...a, points };
  }
  if (a.type === 'line') return { ...a, from: shiftEnd(a.from, dx, dy), to: shiftEnd(a.to, dx, dy) };
  if (a.type === 'markup') return a;
  return { ...a, x: a.x + dx, y: a.y + dy };
}

/** Scales an item from one bounding box to another; both are in the item's page space. */
export function resize<T extends Annotation>(a: T, from: Rect, to: Rect): T {
  const sx = from.w ? to.w / from.w : 1, sy = from.h ? to.h / from.h : 1;
  const map = (p: Point) => ({ x: to.x + (p.x - from.x) * sx, y: to.y + (p.y - from.y) * sy });
  if (a.type === 'ink') {
    const points = a.points.slice();
    for (let i = 0; i < points.length; i += 3) {
      const p = map({ x: points[i]!, y: points[i + 1]! });
      points[i] = p.x; points[i + 1] = p.y;
    }
    return { ...a, points, width: a.width * Math.sqrt(Math.abs(sx * sy)) };
  }
  if (a.type === 'line') return { ...a, from: { ...a.from, ...map(a.from) }, to: { ...a.to, ...map(a.to) } };
  if (a.type === 'markup') return a;
  const corner = map(a);
  const next = { ...a, x: corner.x, y: corner.y, w: a.w * sx, h: a.h * sy };
  // Text reflows to the new width; formulas scale.
  if (next.type === 'math') next.size = Math.max(6, next.size * sy);
  return next;
}

/**
 * Makes the page nearest to the item its anchor, so it travels with the page it was put on.
 * Its place on the canvas does not change.
 */
export function reanchor<T extends Annotation>(a: T, layout: Layout): T {
  if (a.type === 'markup') return a;
  if (a.type === 'line') {
    const move = (end: LineAnnotation['from']) => {
      const world = toWorld(layout, end);
      const next = world && toPage(layout, world);
      return next ? { ...end, ...next } : end;
    };
    const from = move(a.from);
    return { ...a, from, to: move(a.to), page: from.page };
  }
  const bounds = worldBounds(a, layout);
  const old = layout.byPage.get(a.page);
  if (!bounds || !old) return a;
  const target = nearestPage(layout, { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 });
  if (!target || target.page === a.page) return a;
  return { ...translate(a, old.x - target.x, old.y - target.y), page: target.page };
}

/** Rubs out the part of a stroke inside a circle. Null when the circle misses it. */
export function eraseInk(a: InkAnnotation, at: Point, radius: number): number[][] | null {
  const pts = a.points;
  const reach = radius + a.width / 2;
  if (pts.length === 3) return Math.hypot(pts[0]! - at.x, pts[1]! - at.y) <= reach ? [] : null;
  const pieces: number[][] = [];
  let piece: number[] = [];
  let touched = false;
  const inside = (x: number, y: number) => Math.hypot(x - at.x, y - at.y) <= reach;
  const add = (x: number, y: number, p: number) => {
    if (inside(x, y)) {
      touched = true;
      if (piece.length >= 6) pieces.push(piece);
      piece = [];
    } else piece.push(x, y, p);
  };
  add(pts[0]!, pts[1]!, pts[2]!);
  for (let i = 3; i < pts.length; i += 3) {
    const [x0, y0, p0, x1, y1, p1] = pts.slice(i - 3, i + 3) as [number, number, number, number, number, number];
    // Fast strokes have far-apart samples, so check along the segment as well.
    if (segmentDistance(at, { x: x0, y: y0 }, { x: x1, y: y1 }) <= reach) {
      const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / Math.max(0.5, reach / 3));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        add(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, p0 + (p1 - p0) * t);
      }
    }
    add(x1, y1, p1);
  }
  if (!touched) return null;
  if (piece.length >= 6) pieces.push(piece);
  return pieces;
}

/** How far notes reach into the gap of a two-page spread, so the gap can open to fit them. */
export function spreadGutters(items: Iterable<Annotation>, pages: { w: number; h: number }[], order: readonly number[] = pages.map((_, i) => i), max = 520): Map<number, number> {
  const right = new Map<number, number>();
  const left = new Map<number, number>();
  const place = new Map(order.map((page, i) => [page, i]));
  for (const a of items) {
    if (a.type === 'markup' || a.type === 'line') continue;
    const size = pages[a.page];
    const at = place.get(a.page);
    if (!size || at === undefined) continue;
    const r = a.type === 'ink' ? inkRect(a) : a;
    // Items that begin on the page only spill over; items out in the margin need the room.
    const middle = r.x + r.w / 2;
    if (at % 2 === 0 && middle > size.w) right.set(a.page, Math.max(right.get(a.page) ?? 0, r.x + r.w - size.w));
    const mate = order[at - 1]!;
    if (at % 2 === 1 && middle < 0) left.set(mate, Math.max(left.get(mate) ?? 0, -r.x));
  }
  const gutters = new Map<number, number>();
  for (const page of new Set([...right.keys(), ...left.keys()])) {
    gutters.set(page, Math.min(max, (right.get(page) ?? 0) + (left.get(page) ?? 0) + 28));
  }
  return gutters;
}
