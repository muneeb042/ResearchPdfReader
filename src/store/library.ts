import { create } from 'zustand';
import type { Collection, Folder, Id, Paper } from '../model/types';
import { newId } from '../model/types';
import * as repo from '../db/repository';
import { describeStorageError, requestDurableStorage } from '../db/database';
import { importPdf, DuplicatePaper } from '../library/import';
import { useUi } from './ui';

export type LibraryView =
  | { kind: 'all' | 'recent' | 'unfinished' | 'trash' }
  | { kind: 'folder' | 'collection'; id: Id };

export interface ImportJob { name: string; state: string }

interface LibraryState {
  ready: boolean;
  papers: Paper[];
  folders: Folder[];
  collections: Collection[];
  view: LibraryView;
  query: string;
  /** Papers whose full text contains the query. */
  textHits: Map<Id, number>;
  importing: ImportJob[];
  load(): Promise<void>;
  setView(view: LibraryView): void;
  setQuery(query: string): void;
  importFiles(files: File[]): Promise<Paper[]>;
  patch(id: Id, patch: Partial<Paper>): Promise<void>;
  trash(id: Id): Promise<void>;
  restore(id: Id): Promise<void>;
  destroy(id: Id): Promise<void>;
  addFolder(name: string, parentId: Id | null): Promise<void>;
  renameFolder(folder: Folder, name: string): Promise<void>;
  removeFolder(folder: Folder): Promise<void>;
  addCollection(name: string): Promise<void>;
  renameCollection(collection: Collection, name: string): Promise<void>;
  removeCollection(id: Id): Promise<void>;
}

let textCache: Map<Id, string> | null = null;
let searchTimer: ReturnType<typeof setTimeout> | undefined;

async function searchText(query: string): Promise<Map<Id, number>> {
  textCache ??= new Map((await repo.files.allText()).map((t) => [t.paperId, t.pages.join(' ').toLowerCase()]));
  const needle = query.toLowerCase().trim();
  const hits = new Map<Id, number>();
  if (needle.length < 3) return hits;
  for (const [id, text] of textCache) {
    let count = 0;
    for (let at = text.indexOf(needle); at >= 0 && count < 99; at = text.indexOf(needle, at + needle.length)) count++;
    if (count) hits.set(id, count);
  }
  return hits;
}

const attempt = async (work: () => Promise<unknown>) => {
  try { await work(); } catch (error) { useUi.getState().toast(describeStorageError(error), { tone: 'error' }); throw error; }
};

export const useLibrary = create<LibraryState>((set, get) => ({
  ready: false,
  papers: [], folders: [], collections: [],
  view: { kind: 'all' },
  query: '',
  textHits: new Map(),
  importing: [],

  async load() {
    const [papers, folders, collections] = await Promise.all([repo.papers.all(), repo.folders.all(), repo.collections.all()]);
    set({ papers, folders, collections, ready: true });
  },
  setView: (view) => set({ view }),
  setQuery(query) {
    set({ query, textHits: new Map() });
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      const textHits = await searchText(query).catch(() => new Map<Id, number>());
      if (get().query === query) set({ textHits });
    }, 200);
  },

  async importFiles(files) {
    const { toast } = useUi.getState();
    const pdfs = files.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (pdfs.length < files.length) toast('Only PDF files can be imported.', { tone: 'error' });
    const added: Paper[] = [];
    const view = get().view;
    for (const file of pdfs) {
      const job: ImportJob = { name: file.name, state: 'Reading' };
      const update = (state: string) => { job.state = state; set((s) => ({ importing: [...s.importing] })); };
      set((s) => ({ importing: [...s.importing, job] }));
      try {
        const paper = await importPdf(file, {
          folderId: view.kind === 'folder' ? view.id : null,
          collectionIds: view.kind === 'collection' ? [view.id] : [],
        }, update);
        textCache = null;
        added.push(paper);
        set((s) => ({ papers: [...s.papers, paper] }));
      } catch (error) {
        if (error instanceof DuplicatePaper) {
          if (error.paper.deletedAt) await get().restore(error.paper.id);
          added.push(get().papers.find((p) => p.id === error.paper.id) ?? error.paper);
          toast(`“${error.paper.title}” is already in your library.`);
        } else {
          const reason = error instanceof Error && error.name === 'PdfOpenError' ? error.message : null;
          toast(`${file.name}: ${reason ?? (error instanceof Error && !('inner' in error) && error.message ? error.message : describeStorageError(error))}`, { tone: 'error' });
        }
      } finally {
        set((s) => ({ importing: s.importing.filter((j) => j !== job) }));
      }
    }
    if (added.length) void requestDurableStorage();
    return added;
  },

  async patch(id, patch) {
    set((s) => ({ papers: s.papers.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
    await attempt(() => repo.papers.update(id, patch));
  },
  trash: (id) => get().patch(id, { deletedAt: Date.now() }),
  restore: (id) => get().patch(id, { deletedAt: null }),
  async destroy(id) {
    await attempt(() => repo.papers.destroy(id));
    textCache?.delete(id);
    set((s) => ({ papers: s.papers.filter((p) => p.id !== id) }));
  },

  async addFolder(name, parentId) {
    const folder: Folder = { id: newId(), name, parentId, createdAt: Date.now() };
    await attempt(() => repo.folders.put(folder));
    set((s) => ({ folders: [...s.folders, folder], view: { kind: 'folder', id: folder.id } }));
  },
  async renameFolder(folder, name) {
    const next = { ...folder, name };
    await attempt(() => repo.folders.put(next));
    set((s) => ({ folders: s.folders.map((f) => (f.id === folder.id ? next : f)) }));
  },
  async removeFolder(folder) {
    await attempt(() => repo.folders.remove(folder));
    set({ view: { kind: 'all' } });
    await get().load();
  },
  async addCollection(name) {
    const collection: Collection = { id: newId(), name, createdAt: Date.now() };
    await attempt(() => repo.collections.put(collection));
    set((s) => ({ collections: [...s.collections, collection] }));
  },
  async renameCollection(collection, name) {
    const next = { ...collection, name };
    await attempt(() => repo.collections.put(next));
    set((s) => ({ collections: s.collections.map((c) => (c.id === collection.id ? next : c)) }));
  },
  async removeCollection(id) {
    await attempt(() => repo.collections.remove(id));
    set({ view: { kind: 'all' } });
    await get().load();
  },
}));

export const progress = (p: Paper) => (p.status === 'finished' ? 1 : p.pages.length ? p.readPages.length / p.pages.length : 0);
export const isUnfinished = (p: Paper) => p.status === 'reading';

const score = (p: Paper, terms: string[]) => {
  const fields: [string, number][] = [
    [p.title, 5], [p.authors.join(' '), 4], [p.keywords.join(' '), 3], [`${p.year ?? ''} ${p.doi} ${p.source}`, 2], [p.fileName, 1],
  ];
  let total = 0;
  for (const term of terms) {
    const best = Math.max(0, ...fields.map(([text, weight]) => (text.toLowerCase().includes(term) ? weight : 0)));
    if (!best) return 0;
    total += best;
  }
  return total;
};

/** Papers for the current view and search, best match first. */
export function selectPapers(s: Pick<LibraryState, 'papers' | 'view' | 'query' | 'textHits' | 'folders'>): Paper[] {
  const { view } = s;
  const terms = s.query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length && view.kind !== 'trash') {
    return s.papers
      .filter((p) => !p.deletedAt)
      .map((p) => ({ p, rank: score(p, terms) * 1000 + (s.textHits.get(p.id) ?? 0) }))
      .filter((r) => r.rank > 0)
      .sort((a, b) => b.rank - a.rank)
      .map((r) => r.p);
  }
  const opened = (p: Paper) => p.openedAt ?? 0;
  const live = s.papers.filter((p) => !p.deletedAt);
  switch (view.kind) {
    case 'trash': return s.papers.filter((p) => p.deletedAt).sort((a, b) => b.deletedAt! - a.deletedAt!);
    case 'recent': return live.filter((p) => p.openedAt).sort((a, b) => opened(b) - opened(a)).slice(0, 20);
    case 'unfinished': return live.filter(isUnfinished).sort((a, b) => opened(b) - opened(a));
    case 'collection': return live.filter((p) => p.collectionIds.includes(view.id)).sort((a, b) => b.addedAt - a.addedAt);
    case 'folder': {
      const inside = new Set([view.id]);
      for (let grew = true; grew;) {
        grew = false;
        for (const f of s.folders) if (f.parentId && inside.has(f.parentId) && !inside.has(f.id)) { inside.add(f.id); grew = true; }
      }
      return live.filter((p) => p.folderId && inside.has(p.folderId)).sort((a, b) => b.addedAt - a.addedAt);
    }
    default: return live.sort((a, b) => b.addedAt - a.addedAt);
  }
}
