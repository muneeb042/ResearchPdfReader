import type { AddedPdf, Id, LayoutMode, Paper, Size, Workspace } from '../model/types';
import type { PageGroup } from '../canvas/layout';
import { listPages } from '../ui/pageRanges';

/** What undo has to bring back besides the items: which PDFs are on the canvas, and which pages are off it. */
export interface CanvasPages { removedPages: number[]; added: AddedPdf[] }

/** One PDF on the canvas. The paper itself has no id. */
export interface CanvasDocument { id: Id | null; title: string; start: number; count: number }

export const canvasPages = (w: Pick<Workspace, 'removedPages' | 'added'>): CanvasPages => ({ removedPages: w.removedPages ?? [], added: w.added ?? [] });

export function documentsOf(paper: Pick<Paper, 'title' | 'pages'>, added: AddedPdf[] = []): CanvasDocument[] {
  return [
    { id: null, title: paper.title, start: 0, count: paper.pages.length },
    ...added.map((d) => ({ id: d.id, title: d.title, start: d.start, count: d.pages.length })),
  ];
}

/** Page sizes by index. Indices once used by a PDF that was taken off stay empty. */
export function pageSizes(paper: Pick<Paper, 'pages'>, added: AddedPdf[] = []): Size[] {
  const sizes = [...paper.pages];
  for (const d of added) d.pages.forEach((size, i) => { sizes[d.start + i] = size; });
  return sizes;
}

export function groupsOf(paper: Pick<Paper, 'title' | 'pages'>, { removedPages, added }: CanvasPages, mode: LayoutMode, current: number, seen: ReadonlyMap<Id | null, number> = new Map()): PageGroup[] {
  const gone = new Set(removedPages);
  const documents = documentsOf(paper, added);
  const pages = (d: CanvasDocument) => Array.from({ length: d.count }, (_, i) => d.start + i);
  // A record that would leave nothing on the canvas is ignored.
  if (documents.every((d) => pages(d).every((p) => gone.has(p)))) gone.clear();
  return documents.map((d, i) => {
    const order = pages(d).filter((p) => !gone.has(p));
    const last = seen.get(d.id);
    const shown = order.includes(current) ? current : last !== undefined && order.includes(last) ? last : order[0] ?? d.start;
    const it = added[i - 1];
    return { id: d.id, start: d.start, count: d.count, order, shown, place: it?.place ?? 'right', by: it?.by?.[mode] ?? { x: 0, y: 0 } };
  });
}

export const documentAt = (documents: readonly CanvasDocument[], page: number) =>
  documents.find((d) => page >= d.start && page < d.start + d.count) ?? documents[0]!;

const short = (title: string) => (title.length > 42 ? `${title.slice(0, 40).trimEnd()}…` : title);

/** "page 3", or "page 3 of “Title”" for a PDF that was added. */
export function pageName(documents: readonly CanvasDocument[], page: number): string {
  const d = documentAt(documents, page);
  return `page ${page - d.start + 1}${d.id === null ? '' : ` of “${short(d.title)}”`}`;
}

/** Several pages in words: "pages 3, 8–12 and page 1 of “Title”". */
export function namePages(documents: readonly CanvasDocument[], pages: readonly number[]): string {
  return documents.flatMap((d) => {
    const own = pages.filter((p) => p >= d.start && p < d.start + d.count).map((p) => p - d.start);
    return own.length ? [`${own.length === 1 ? 'page' : 'pages'} ${listPages(own)}${d.id === null ? '' : ` of “${short(d.title)}”`}`] : [];
  }).join(' and ');
}

export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
