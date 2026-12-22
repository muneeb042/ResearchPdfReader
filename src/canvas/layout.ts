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
  pageCount: number;
}

/** Room needed between the two pages of a spread, keyed by the left page's index. */
export type Gutters = ReadonlyMap<number, number>;

/** Places pages in world space (PDF points). Rows are centred on x = 0. */
export function computeLayout(pages: Size[], mode: LayoutMode, current: number, gutters: Gutters = new Map()): Layout {
  const placed: PlacedPage[] = [];
  if (mode === 'single') {
    const size = pages[current];
    if (size) placed.push({ page: current, x: -size.w / 2, y: 0, ...size });
  } else if (mode === 'continuous') {
    let y = 0;
    pages.forEach((size, page) => {
      placed.push({ page, x: -size.w / 2, y, ...size });
      y += size.h + ROW_GAP;
    });
  } else {
    let y = 0;
    for (let page = 0; page < pages.length; page += 2) {
      const left = pages[page]!;
      const right = pages[page + 1];
      const gap = Math.max(PAGE_GAP, gutters.get(page) ?? 0);
      placed.push({ page, x: -gap / 2 - left.w, y, ...left });
      if (right) placed.push({ page: page + 1, x: gap / 2, y, ...right });
      y += Math.max(left.h, right?.h ?? 0) + ROW_GAP;
    }
  }
  return {
    mode,
    placed,
    byPage: new Map(placed.map((p) => [p.page, p])),
    bounds: union(placed) ?? { x: 0, y: 0, w: 0, h: 0 },
    pageCount: pages.length,
  };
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
