import type { Id, LayoutMode, Point, PagePoint, Placement, Rect, Size } from '../model/types';

export const PAGE_GAP = 28;
export const ROW_GAP = 44;
/** Space between two documents on one canvas, enough for notes in both margins. */
export const DOCUMENT_GAP = 240;

export interface PlacedPage extends Rect { page: number }

/** The pages of one PDF on the canvas. The paper itself comes first and has no id. */
export interface PageGroup {
  id: Id | null;
  /** Index of its first page. Page indices run on through every PDF on the canvas and are never reused. */
  start: number;
  count: number;
  /** Pages that haven't been removed, in reading order. */
  order: number[];
  /** The page to show when only one page of each PDF is shown. */
  shown: number;
  place: Placement;
  /** How far the reader moved it from its place. */
  by: Point;
}
export interface PlacedGroup extends PageGroup { rect: Rect | null }

export interface Layout {
  mode: LayoutMode;
  /** Pages on the canvas, in order. In single mode this is one page of each PDF. */
  placed: PlacedPage[];
  byPage: Map<number, PlacedPage>;
  bounds: Rect;
  /** Every page that hasn't been removed, in reading order. */
  order: number[];
  groups: PlacedGroup[];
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

export const mainGroup = (order: number[], count: number, shown: number): PageGroup =>
  ({ id: null, start: 0, count, order, shown, place: 'right', by: { x: 0, y: 0 } });

/** Places the pages of one PDF. Rows are centred on x = 0, and the first starts at y = 0. */
function placePages(pages: Size[], mode: LayoutMode, group: PageGroup, gutters: Gutters): PlacedPage[] {
  const { order } = group;
  const placed: PlacedPage[] = [];
  if (mode === 'single') {
    const size = order.includes(group.shown) ? pages[group.shown] : undefined;
    if (size) placed.push({ page: group.shown, x: -size.w / 2, y: 0, ...size });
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
  return placed;
}

/** Places every PDF in world space (PDF points): the paper in the middle, the others around it. */
export function computeLayout(
  pages: Size[], mode: LayoutMode, current: number, gutters: Gutters = new Map(),
  groups: PageGroup[] = [mainGroup(shownPages(pages.length), pages.length, current)],
): Layout {
  const placed: PlacedPage[] = [];
  const done: PlacedGroup[] = [];
  let left = 0, right = 0, below = 0;
  for (const group of groups) {
    const own = placePages(pages, mode, group, gutters);
    const b = union(own);
    if (!b) { done.push({ ...group, rect: null }); continue; }
    let x = 0, y = 0;
    if (group.id === null) { left = b.x; right = b.x + b.w; below = b.h; }
    else if (group.place === 'right') { x = right + DOCUMENT_GAP - b.x; right += DOCUMENT_GAP + b.w; }
    else if (group.place === 'left') { x = left - DOCUMENT_GAP - b.w - b.x; left -= DOCUMENT_GAP + b.w; }
    else { y = below + DOCUMENT_GAP / 2; below += DOCUMENT_GAP / 2 + b.h; }
    x += group.by.x; y += group.by.y;
    for (const p of own) placed.push({ ...p, x: p.x + x, y: p.y + y });
    done.push({ ...group, rect: { ...b, x: b.x + x, y: b.y + y } });
  }
  return {
    mode,
    placed,
    byPage: new Map(placed.map((p) => [p.page, p])),
    bounds: union(placed) ?? { x: 0, y: 0, w: 0, h: 0 },
    order: groups.flatMap((g) => g.order),
    groups: done,
  };
}

export const groupOf = (layout: Layout, page: number): PlacedGroup | undefined =>
  layout.groups.find((g) => page >= g.start && page < g.start + g.count);

/** The number printed for a page, counted within its own PDF. */
export const pageNumber = (layout: Layout, page: number) => page - (groupOf(layout, page)?.start ?? 0) + 1;

/** The page and, in two-page view, the one beside it, left first. */
export function rowOf(layout: Layout, page: number): number[] {
  if (layout.mode !== 'double') return [page];
  const order = groupOf(layout, page)?.order ?? [];
  const at = order.indexOf(page);
  return at < 0 ? [page] : order.slice(at - (at % 2), at - (at % 2) + 2);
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
