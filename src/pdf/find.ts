import { create } from 'zustand';
import type { PageRect } from '../model/types';
import { useWorkspace } from '../store/workspace';
import { findInPage, rangeQuads, type PaperText } from './text';

interface FindState {
  query: string;
  hits: PageRect[][];
  current: number;
  search(query: string): void;
  step(by: number): void;
  /** Finds the same words again after pages were removed or brought back. */
  refresh(): void;
  clear(): void;
}

const findAll = (text: PaperText, order: number[], query: string) =>
  order.flatMap((page) => text.pages[page] ?? []).flatMap((p) => findInPage(p, query)).map((r) => rangeQuads(text, r)).filter((q) => q.length);

/** Find in the open paper. Matches across line breaks and hyphenated words. */
export const useFind = create<FindState>((set, get) => ({
  query: '', hits: [], current: -1,
  search(query) {
    const { text, page, layout, jumpTo } = useWorkspace.getState();
    if (!text || !query.trim()) { set({ query, hits: [], current: -1 }); return; }
    const hits = findAll(text, layout.order, query);
    const current = Math.max(0, hits.findIndex((q) => q[0]!.page >= page));
    set({ query, hits, current: hits.length ? current : -1 });
    if (hits.length) jumpTo(hits[current]!);
  },
  step(by) {
    const { hits, current } = get();
    if (!hits.length) return;
    const next = (current + by + hits.length) % hits.length;
    set({ current: next });
    useWorkspace.getState().jumpTo(hits[next]!);
  },
  refresh() {
    const { text, layout, page } = useWorkspace.getState();
    const { query } = get();
    if (!text || !query.trim()) return;
    const hits = findAll(text, layout.order, query);
    set({ hits, current: hits.length ? Math.max(0, hits.findIndex((q) => q[0]!.page >= page)) : -1 });
  },
  clear: () => set({ query: '', hits: [], current: -1 }),
}));
