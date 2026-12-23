import type { LayoutMode, Point, PagePoint, Rect, Size } from '../model/types';

export const PAGE_GAP = 28;
export const ROW_GAP = 44;

export interface PlacedPage extends Rect { page: number }

export interface Layout {
  mode: LayoutMode;
  /** Pages on the canvas, in order. In single mode this is just the current page. */
  placed: PlacedPage[];
  byPage: Map<number, PlacedPage>;
  bounds: Rect;
  /** Every page that hasn't been removed, in reading order. */
  order: number[];
}

/** Room needed between the two pages of a spread, keyed by the left page's index. */
export type Gutters = ReadonlyMap<number, number>;

/** Pages left on the canvas. A record that would leave none is ignored. */
export function shownPages(count: number, removed: Iterable<number> = []): number[] {
  const gone = new Set(removed);
  const all = Array.from({ length: count }, (_, i) => i);
  const left = all.filter((page) => !gone.has(page));
  return left.length ? left : all;
}

/** The page itself, or when it was removed, the next one still there. */
export const nearestShown = (order: readonly number[], page: number) => order.find((p) => p >= page) ?? order.at(-1) ?? 0;

/** Places pages in world space (PDF points). Rows are centred on x = 0. */
export function computeLayout(pages: Size[], mode: LayoutMode, current: number, gutters: Gutters = new Map(), order = shownPages(pages.length)): Layout {
  const placed: PlacedPage[] = [];
  if (mode === 'single') {
    const size = order.includes(current) ? pages[current] : undefined;
    if (size) placed.push({ page: current, x: -size.w / 2, y: 0, ...size });
  } else if (mode === 'continuous') {
    let y = 0;
    for (const page of order) {
      const size = pages[page]!;
      placed.push({ page, x: -size.w / 2, y, ...size });
      y += size.h + ROW_GAP;
    }
  } else {
    let y = 0;
    for (let i = 0; i < order.length; i += 2) {
      const page = order[i]!, mate = order[i + 1];
      const left = pages[page]!;
      const right = mate === undefined ? undefined : pages[mate];
      const gap = Math.max(PAGE_GAP, gutters.get(page) ?? 0);
      placed.push({ page, x: -gap / 2 - left.w, y, ...left });
      if (right) placed.push({ page: mate!, x: gap / 2, y, ...right });
      y += Math.max(left.h, right?.h ?? 0) + ROW_GAP;
    }
  }
  return {
    mode,
    placed,
    byPage: new Map(placed.map((p) => [p.page, p])),
    bounds: union(placed) ?? { x: 0, y: 0, w: 0, h: 0 },
    order,
  };
}

/** The page and, in two-page view, the one beside it, left first. */
export function rowOf(layout: Layout, page: number): number[] {
  if (layout.mode !== 'double') return [page];
  const at = layout.order.indexOf(page);
  return at < 0 ? [page] : layout.order.slice(at - (at % 2), at - (at % 2) + 2);
}

export function union(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function distance(r: Rect, p: Point): number {
  const dx = Math.max(r.x - p.x, 0, p.x - r.x - r.w);
  const dy = Math.max(r.y - p.y, 0, p.y - r.y - r.h);
  return Math.hypot(dx, dy);
}

/** The page a world point belongs to: the one under it, or else the nearest one. */
export function nearestPage(layout: Layout, p: Point): PlacedPage | null {
  let best: PlacedPage | null = null;
  let bestDistance = Infinity;
  for (const page of layout.placed) {
    const d = distance(page, p);
    if (d < bestDistance) { best = page; bestDistance = d; }
    if (d === 0) break;
  }
  return best;
}

export function pageAt(layout: Layout, p: Point): PlacedPage | null {
  const page = nearestPage(layout, p);
  return page && distance(page, p) === 0 ? page : null;
}

export function toWorld(layout: Layout, p: PagePoint): Point | null {
  const page = layout.byPage.get(p.page);
  return page ? { x: page.x + p.x, y: page.y + p.y } : null;
}

export function toPage(layout: Layout, p: Point, page?: number): PagePoint | null {
  const target = page === undefined ? nearestPage(layout, p) : layout.byPage.get(page);
  return target ? { page: target.page, x: p.x - target.x, y: p.y - target.y } : null;
}
