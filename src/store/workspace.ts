import { create } from 'zustand';
import type {
  Annotation, Id, LayoutMode, LineAnnotation, PagePoint, PageRect, Paper, Placement, Point, Rect, SavedView, Size, Workspace, AddedPdf,
} from '../model/types';
import { newId } from '../model/types';
import * as repo from '../db/repository';
import { AnnotationSaver, type SaveState } from '../db/saver';
import { openPdf, type PDFDocumentProxy } from '../pdf/pdfjs';
import { PageRenderer } from '../pdf/renderer';
import { PageSource } from '../pdf/source';
import { expandRange, extractPaperText, joinTexts, rangeQuads, rangeText, shiftText, type Granularity, type PaperText, type TextRange } from '../pdf/text';
import { computeLayout, groupOf, nearestShown, rowOf, toWorld, union, type Layout } from '../canvas/layout';
import { fit, screenToWorld, visibleWorld, type FitMode, type Viewport } from '../canvas/viewport';
import { reanchor, spreadGutters, worldBounds, isMovable, translate } from '../annotations/geometry';
import { History, type Change, type Step } from './history';
import { useLibrary } from './library';
import { useUi } from './ui';
import { useView } from './view';
import { canvasPages, capital, documentsOf, groupsOf, namePages, pageName, pageSizes, type CanvasDocument, type CanvasPages } from './documents';

export interface TextSelection { range: TextRange; quads: PageRect[]; text: string }

export interface Session {
  paper: Paper;
  workspace: Workspace;
  workspaces: Workspace[];
  doc: PDFDocumentProxy;
  /** Every PDF on the canvas, the paper first, and the sizes of all their pages. */
  documents: CanvasDocument[];
  pages: Size[];
  source: PageSource;
  renderer: PageRenderer;
}

type Phase = { kind: 'empty' } | { kind: 'loading'; title: string } | { kind: 'error'; message: string; paperId: Id } | { kind: 'open' };

interface WorkspaceState {
  phase: Phase;
  tabs: Id[];
  session: Session | null;
  text: PaperText | null;
  layout: Layout;
  page: number;
  annotations: Map<Id, Annotation>;
  /** Uncommitted versions shown while dragging. */
  drafts: Map<Id, Annotation | null> | null;
  selection: ReadonlySet<Id>;
  editing: Id | null;
  textSelection: TextSelection | null;
  /** Rectangles flashed after jumping to a passage. */
  flash: { quads: PageRect[]; at: number } | null;
  canUndo: boolean;
  canRedo: boolean;
  save: SaveState;

  openPaper(paperId: Id, workspaceId?: Id): Promise<void>;
  closePaper(paperId: Id): Promise<void>;
  goHome(): Promise<void>;
  flushAll(): Promise<void>;

  setLayout(mode: LayoutMode): void;
  goToPage(page: number, options?: { y?: number; animate?: boolean }): void;
  jumpTo(quads: PageRect[]): void;
  fitView(mode: FitMode): void;
  zoomTo(zoom: number, at?: Point): void;
  trackPage(): void;

  commit(changes: Iterable<Annotation | { remove: Id }>, key?: string): void;
  discard(id: Id): void;
  /** Stores a measured height without adding an undo step. */
  settleHeight(id: Id, h: number): void;
  settleSize(id: Id, w: number, h: number): void;
  undo(): void;
  redo(): void;
  setDrafts(drafts: Map<Id, Annotation | null> | null): void;
  select(ids: Iterable<Id>): void;
  edit(id: Id | null): void;
  setTextRange(range: TextRange | null): void;
  removeSelected(): void;
  duplicate(ids: Iterable<Id>): void;
  /** Takes pages off this canvas. The PDF and everything written on them stay. */
  removePages(pages: number[]): void;
  restorePages(pages?: number[]): void;
  /** Puts another PDF on this canvas, beside the paper or with its corner at a point. Its file is stored already. */
  addDocument(added: Pick<AddedPdf, 'id' | 'title' | 'pages'>, doc: PDFDocumentProxy, at?: Point): Promise<void>;
  /** Moves an added PDF. Only the last call of a drag is an undo step. */
  moveDocument(id: Id, by: Point, done: boolean): void;
  placeDocument(id: Id, place: Placement): void;
  removeDocument(id: Id): void;
  /** Adds copies of items, on the current page if they came from another one. */
  paste(items: Annotation[]): void;

  addWorkspace(name: string): Promise<void>;
  renameWorkspace(name: string): Promise<void>;
  removeWorkspace(): Promise<void>;
}

const emptyLayout = computeLayout([], 'continuous', 0);
let history = new History();
let openToken = 0;
let textAbort: AbortController | null = null;
let viewTimer: ReturnType<typeof setTimeout> | undefined;
let readTimer: ReturnType<typeof setTimeout> | undefined;
let nextZ = Date.now();
/** Latest write of which pages are off the canvas. */
let pagesWrite: Promise<unknown> = Promise.resolve();
/** Text of each PDF on the canvas, with canvas-wide page indices. */
let texts = new Map<Id | null, PaperText>();
let seen = new Map<Id | null, number>();
let reading: Promise<void> = Promise.resolve();
/** How the canvas was before the drag in progress. */
let dragFrom: CanvasPages | null = null;

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('paper-workspace');

export const takeZ = () => ++nextZ;

const saver = new AnnotationSaver(
  (save) => useWorkspace.setState({ save }),
  () => { const id = useWorkspace.getState().session?.workspace.id; if (id) channel?.postMessage(id); },
);

export const useWorkspace = create<WorkspaceState>((set, get) => {
  const historyFlags = () => ({ canUndo: history.canUndo, canRedo: history.canRedo });

  /** Writes [id, value] pairs into state and storage. */
  const write = (values: [Id, Annotation | null][]) => {
    const annotations = new Map(get().annotations);
    for (const [id, value] of values) if (value) annotations.set(id, value); else annotations.delete(id);
    const selection = new Set([...get().selection].filter((id) => annotations.has(id)));
    const editing = get().editing;
    set({ annotations, selection, drafts: null, editing: editing && annotations.has(editing) ? editing : null, ...historyFlags() });
    saver.queue(values);
  };

  const relayout = (mode: LayoutMode, page: number) => {
    const { session, annotations } = get();
    if (!session) return emptyLayout;
    const { pages, paper, workspace } = session;
    const groups = groupsOf(paper, canvasPages(workspace), mode, page, seen);
    const gutters = new Map(mode === 'double' ? groups.flatMap((g) => [...spreadGutters(annotations.values(), pages, g.order)]) : []);
    session.workspace.gutters = [...gutters];
    return computeLayout(pages, mode, page, gutters, groups);
  };

  /** Puts a new set of PDFs and pages in the session, without laying them out. */
  const setCanvas = (canvas: CanvasPages) => {
    const { session, text } = get();
    if (!session) return;
    const workspace = { ...session.workspace, ...canvas };
    const documents = documentsOf(session.paper, canvas.added);
    session.source.documents = documents;
    set({
      session: { ...session, workspace, documents, pages: pageSizes(session.paper, canvas.added), workspaces: session.workspaces.map((w) => (w.id === workspace.id ? workspace : w)) },
      text: text && gatherText(documents),
    });
  };
  const gatherText = (documents: CanvasDocument[]) => joinTexts(documents.flatMap((d) => texts.get(d.id) ?? []));

  /** Reads the text of every PDF on the canvas that hasn't been read yet, the paper first. */
  const readTexts = () => { const signal = textAbort?.signal; if (signal) reading = reading.then(() => readMissing(signal)); };
  const readMissing = async (signal: AbortSignal) => {
    const { session } = get();
    if (!session || signal.aborted) return;
    for (const d of session.documents) {
      if (texts.has(d.id)) continue;
      try {
        const text = await extractPaperText(await session.source.open(d.id), signal);
        if (signal.aborted) return;
        texts.set(d.id, shiftText(text, d.start));
        const now = get().session;
        if (now) set({ text: gatherText(now.documents) });
      } catch (error) {
        if (signal.aborted) return;
        console.error(error);
        useUi.getState().toast(`The text of “${d.title}” could not be read, so text selection is off for it.`, { tone: 'error' });
      }
    }
  };

  /** Lays out a changed set of PDFs and pages. What was on screen stays put when it can. */
  const showCanvas = (canvas: CanvasPages, goTo?: number | null) => {
    const { session, layout: old, page: current } = get();
    if (!session) return;
    setCanvas(canvas);
    const order = groupsOf(session.paper, canvas, old.mode, current).flatMap((g) => g.order);
    const page = goTo ?? (order.includes(current) ? current : nearestShown(groupOf(old, current)?.order.filter((p) => order.includes(p)) ?? order, current));
    const kept = order.includes(page) ? page : order[0]!;
    const layout = relayout(old.mode, kept);
    const selection = new Set([...get().selection].filter((id) => onCanvas(get().annotations.get(id)!, order)));
    set({ layout, page: kept, selection, drafts: null, textSelection: null, flash: null });
    readTexts();
    // When the page being read goes, the next one takes its place.
    const before = old.byPage.get(current), after = layout.byPage.get(kept)!;
    const v = useView.getState();
    const together = groupOf(old, current)?.id === groupOf(layout, kept)?.id;
    const centre = (l: Layout, p: number) => { const r = groupOf(l, p)?.rect; return r ? r.x + r.w / 2 : 0; };
    if (goTo === null) { /* The caller decides what to look at. */ }
    else if (before && together && goTo === undefined) v.set({ x: v.x + centre(layout, kept) - centre(old, current), y: v.y + after.y - before.y, zoom: v.zoom });
    else get().goToPage(kept, { animate: false });
    void persistView();
  };
  const saveCanvas = () => {
    const { session } = get();
    if (!session) return;
    const { id, nextPage } = session.workspace;
    const canvas = canvasPages(session.workspace);
    pagesWrite = repo.workspaces.update(id, { ...canvas, ...(nextPage === undefined ? {} : { nextPage }) }).then(
      () => channel?.postMessage(id),
      (error) => { console.error(error); useUi.getState().toast('This change to the pages could not be saved.', { tone: 'error' }); },
    );
  };
  const changeCanvas = (after: CanvasPages, goTo?: number | null, changes: Map<Id, Change> = new Map()) => {
    const { session } = get();
    if (!session) return;
    history.recordPages({ before: canvasPages(session.workspace), after }, changes);
    if (changes.size) write([...changes].map(([id, c]) => [id, c.after]));
    showCanvas(after, goTo);
    saveCanvas();
    set(historyFlags());
  };
  const changePages = (next: number[], goTo?: number) => changeCanvas({ ...canvasPages(get().session!.workspace), removedPages: [...new Set(next)].sort((a, b) => a - b) }, goTo);
  const apply = ({ values, canvas }: Step) => {
    write(values);
    if (!canvas) return;
    // Show what came back, so undoing is visible wherever the reader is.
    const { order } = get().layout;
    const next = groupsOf(get().session!.paper, canvas, get().layout.mode, get().page).flatMap((g) => g.order);
    showCanvas(canvas, next.find((p) => !order.includes(p)));
    saveCanvas();
  };
  const offerBack = (page: number) => useUi.getState().toast(`${capital(pageName(get().session!.documents, page))} was removed from the canvas`, {
    action: { label: 'Bring back', run: () => get().restorePages([page]) },
  });

  const savedView = (): SavedView | null => {
    const v = useView.getState();
    const { layout, page } = get();
    const origin = layout.byPage.get(page);
    if (!origin || !v.stage.w) return null;
    const centre = screenToWorld(v, { x: v.stage.w / 2, y: v.stage.h / 2 });
    return { page, x: centre.x - origin.x, y: centre.y - origin.y, zoom: v.zoom };
  };

  const applyView = (layout: Layout, view: SavedView): boolean => {
    const { stage, set: setView } = useView.getState();
    const centre = toWorld(layout, view);
    if (!centre || !stage.w) return false;
    setView({ x: centre.x - stage.w / 2 / view.zoom, y: centre.y - stage.h / 2 / view.zoom, zoom: view.zoom });
    return true;
  };

  /** First look at a paper: comfortable reading size with open margins on both sides. */
  const openingView = (layout: Layout, page: number): Viewport | null => {
    const { stage } = useView.getState();
    const row = rowRect(layout, page);
    if (!row || !stage.w) return null;
    const share = stage.w < 700 ? 0.94 : 0.66;
    const zoom = Math.min((stage.w * share) / row.w, 1.75);
    return { x: row.x + row.w / 2 - stage.w / 2 / zoom, y: row.y - 32 / zoom, zoom };
  };

  const persistView = async () => {
    clearTimeout(viewTimer);
    const { session, page, layout } = get();
    const view = savedView();
    if (!session || !view) return;
    const patch = { view, page, layout: layout.mode, gutters: session.workspace.gutters ?? [], seen: [...seen.values()] };
    Object.assign(session.workspace, patch);
    await repo.workspaces.update(session.workspace.id, patch).catch(() => {});
  };

  const markRead = (page: number) => {
    clearTimeout(readTimer);
    readTimer = setTimeout(() => {
      const { session } = get();
      const paper = session && useLibrary.getState().papers.find((p) => p.id === session.paper.id);
      // Progress is about the paper itself.
      if (!paper || get().page !== page || page >= paper.pages.length) return;
      const seen = new Set(paper.readPages).add(page);
      const row = rowOf(get().layout, page);
      if (row[0] === page) for (const p of row) seen.add(p);
      if (seen.size !== paper.readPages.length || paper.currentPage !== page) {
        void useLibrary.getState().patch(paper.id, { currentPage: page, readPages: [...seen].sort((a, b) => a - b) }).catch(() => {});
      }
    }, 1500);
  };

  const setPage = (page: number) => {
    seen.set(groupOf(get().layout, page)?.id ?? null, page);
    if (page !== get().page) { set({ page }); } markRead(page);
  };

  const leave = async () => {
    const { session } = get();
    if (!session) return;
    get().edit(null);
    await persistView();
    await Promise.all([saver.flush(), pagesWrite]);
    textAbort?.abort();
    clearTimeout(readTimer);
    session.source.destroy();
  };

  const resetSession = {
    session: null, text: null, layout: emptyLayout, page: 0, annotations: new Map<Id, Annotation>(), drafts: null,
    selection: new Set<Id>(), editing: null, textSelection: null, flash: null, canUndo: false, canRedo: false,
  };
  const saveTabs = () => void repo.settings.set('tabs', { tabs: get().tabs, active: get().session?.paper.id ?? null }).catch(() => {});

  // View changes are frequent: note the page now, save once things settle.
  useView.subscribe((v, old) => {
    const { session } = get();
    if (!session) return;
    if (v.stage !== old.stage) {
      // First measurement after opening, or a window resize: keep the same spot centred.
      if (!old.stage.w) {
        const { workspace } = session;
        if (!workspace.view || !applyView(get().layout, workspace.view)) {
          const first = openingView(get().layout, get().page);
          if (first) v.set(first);
        }
      } else if (v.stage.w && old.x === v.x && old.zoom === v.zoom) {
        v.set({ x: v.x - (v.stage.w - old.stage.w) / 2 / v.zoom, y: v.y, zoom: v.zoom });
      }
      return;
    }
    get().trackPage();
    clearTimeout(viewTimer);
    viewTimer = setTimeout(() => void persistView(), 300);
  });

  channel?.addEventListener('message', async (event: MessageEvent<Id>) => {
    const { session, editing, drafts } = get();
    if (!session || session.workspace.id !== event.data || editing || drafts || saver.dirty) return;
    const [items, stored] = await Promise.all([repo.annotations.forWorkspace(session.workspace.id), repo.workspaces.get(session.workspace.id)]);
    if (get().session !== session || saver.dirty) return;
    history = new History();
    set({ annotations: new Map(items.map((a) => [a.id, a])), selection: new Set(), ...historyFlags() });
    if (stored && JSON.stringify(canvasPages(stored)) !== JSON.stringify(canvasPages(session.workspace))) { session.workspace.nextPage = stored.nextPage; showCanvas(canvasPages(stored)); }
  });

  return {
    phase: { kind: 'empty' },
    tabs: [],
    ...resetSession,
    save: { status: 'saved' },

    async openPaper(paperId, workspaceId) {
      const current = get().session;
      if (current?.paper.id === paperId && (!workspaceId || current.workspace.id === workspaceId)) return;
      const token = ++openToken;
      await leave();
      const known = useLibrary.getState().papers.find((p) => p.id === paperId);
      set({ ...resetSession, phase: { kind: 'loading', title: known?.title ?? '' } });
      try {
        const paper = known ?? (await repo.papers.get(paperId));
        const data = await repo.files.get(paperId);
        if (!paper || !data) throw new Error('This paper’s file is missing from storage. Import the PDF again.');
        const spaces = await repo.workspaces.forPaper(paperId);
        if (!spaces.length) {
          const fresh = repo.blankWorkspace(paperId, 'Main workspace');
          await repo.workspaces.put(fresh);
          spaces.push(fresh);
        }
        const workspace = spaces.find((w) => w.id === (workspaceId ?? paper.activeWorkspaceId)) ?? spaces[0]!;
        const [doc, items] = await Promise.all([openPdf(data), repo.annotations.forWorkspace(workspace.id)]);
        if (token !== openToken) { void doc.loadingTask.destroy(); return; }

        history = new History();
        nextZ = Math.max(nextZ, ...items.map((a) => a.z));
        const annotations = new Map(items.map((a) => [a.id, a]));
        const canvas = canvasPages(workspace);
        const documents = documentsOf(paper, canvas.added);
        const pages = pageSizes(paper, canvas.added);
        texts = new Map();
        seen = new Map((workspace.seen ?? []).flatMap((p) => { const d = documents.find((x) => p >= x.start && p < x.start + x.count); return d ? [[d.id, p] as const] : []; }));
        dragFrom = null;
        const page = nearestShown(groupsOf(paper, canvas, workspace.layout, workspace.page).flatMap((g) => g.order), workspace.page);
        const layout = computeLayout(pages, workspace.layout, page, new Map(workspace.gutters), groupsOf(paper, canvas, workspace.layout, page, seen));
        const source = new PageSource(doc, documents);
        set({
          phase: { kind: 'open' }, annotations, layout, page,
          session: { paper, workspace, workspaces: spaces, doc, documents, pages, source, renderer: new PageRenderer(source) },
          tabs: get().tabs.includes(paperId) ? get().tabs : [...get().tabs, paperId],
          ...historyFlags(),
        });
        if (!workspace.view || !applyView(layout, workspace.view)) {
          const first = openingView(layout, page);
          if (first) useView.getState().set(first);
        }
        markRead(page);
        saveTabs();
        void useLibrary.getState().patch(paperId, {
          openedAt: Date.now(), activeWorkspaceId: workspace.id,
          ...(paper.status === 'unread' ? { status: 'reading' as const } : {}),
        }).catch(() => {});

        textAbort = new AbortController();
        readTexts();
        void repo.assets.tidy(paperId).catch(() => {});
      } catch (error) {
        if (token !== openToken) return;
        set({ phase: { kind: 'error', paperId, message: error instanceof Error ? error.message : 'This paper could not be opened.' } });
      }
    },

    async closePaper(paperId) {
      const { tabs, session } = get();
      const at = tabs.indexOf(paperId);
      const rest = tabs.filter((t) => t !== paperId);
      set({ tabs: rest });
      if (session?.paper.id === paperId) {
        const next = rest[Math.min(at, rest.length - 1)];
        if (next) await get().openPaper(next);
        else await get().goHome();
      }
      saveTabs();
    },

    async goHome() {
      openToken++;
      await leave();
      set({ ...resetSession, phase: { kind: 'empty' } });
      saveTabs();
    },

    async flushAll() { await Promise.all([persistView(), saver.flush(), pagesWrite]); },

    setLayout(mode) {
      const { session, page } = get();
      if (!session || get().layout.mode === mode) return;
      const layout = relayout(mode, page);
      set({ layout, textSelection: null });
      const { stage } = useView.getState();
      const row = rowRect(layout, page);
      if (row && stage.w) {
        const zoom = useView.getState().zoom;
        if (mode === 'double') useView.getState().set(fit(row, stage, 'page'));
        else if (mode === 'single') useView.getState().set(fit(row, stage, 'page'));
        else {
          const first = openingView(layout, page);
          if (first) useView.getState().set(first); else useView.getState().set({ ...useView.getState(), zoom });
        }
      }
      void persistView();
    },

    goToPage(target, { y = 0, animate = true } = {}) {
      const { session, layout: old } = get();
      if (!session) return;
      const page = Math.min(session.pages.length - 1, Math.max(0, target));
      if (!old.order.includes(page)) { offerBack(page); return; }
      const view = useView.getState();
      const from = old.byPage.get(get().page);
      const layout = old.mode === 'single' ? relayout('single', page) : old;
      if (layout !== old) set({ layout, textSelection: null });
      setPage(page);
      const to = layout.byPage.get(page);
      if (!to) return;
      const row = rowRect(layout, page)!;
      const before = from && rowRect(old, from.page);
      const rowTop = y ? to.y + y - (view.stage.h * 0.2) / view.zoom : row.y - 28 / view.zoom;
      // A page that fits stays centred; otherwise keep the sideways position within the row.
      const fitsHeight = row.h * view.zoom < view.stage.h;
      const next = {
        x: before ? view.x - (before.x + before.w / 2) + (row.x + row.w / 2) : view.x,
        y: fitsHeight && !y ? row.y + row.h / 2 - view.stage.h / 2 / view.zoom : rowTop,
        zoom: view.zoom,
      };
      // Bring the page back when the view had wandered off sideways.
      if (next.x > row.x + row.w || next.x + view.stage.w / view.zoom < row.x) next.x = row.x + row.w / 2 - view.stage.w / 2 / view.zoom;
      if (animate && layout === old && Math.abs(next.y - view.y) * view.zoom < view.stage.h * 3) view.animateTo(next);
      else view.set(next);
    },

    jumpTo(quads) {
      const first = quads.find((q) => get().layout.order.includes(q.page));
      if (!first) { if (quads[0]) offerBack(quads[0].page); return; }
      if (!get().layout.byPage.has(first.page)) get().goToPage(first.page, { animate: false });
      const { layout } = get();
      const area = union(quads.filter((q) => q.page === first.page).map((q) => {
        const p = layout.byPage.get(q.page)!;
        return { x: p.x + q.x, y: p.y + q.y, w: q.w, h: q.h };
      }))!;
      const v = useView.getState();
      const seen = visibleWorld(v, v.stage);
      const inside = area.x >= seen.x && area.x + area.w <= seen.x + seen.w && area.y >= seen.y && area.y + area.h <= seen.y + seen.h;
      if (!inside) {
        const x = area.w < seen.w ? area.x + area.w / 2 - seen.w / 2 : area.x - 20 / v.zoom;
        // Keep the page centred when that still shows the passage.
        const page = layout.byPage.get(first.page)!;
        const centred = page.x + page.w / 2 - seen.w / 2;
        const usable = centred <= area.x && centred + seen.w >= area.x + area.w;
        v.animateTo({ x: usable ? centred : x, y: area.y - seen.h * 0.3, zoom: v.zoom });
      }
      set({ flash: { quads, at: Date.now() } });
    },

    fitView(mode) {
      const { layout, page } = get();
      const row = rowRect(layout, page);
      const v = useView.getState();
      if (!row || !v.stage.w) return;
      const next = fit(row, v.stage, mode);
      if (mode === 'width') {
        // Stay at the same height on the page.
        const middle = v.y + v.stage.h / 2 / v.zoom;
        if (middle > row.y && middle < row.y + row.h) next.y = Math.max(row.y - 32 / next.zoom, middle - v.stage.h / 2 / next.zoom);
      }
      v.animateTo(next);
    },

    zoomTo(zoom, at) {
      const v = useView.getState();
      const p = at ?? { x: v.stage.w / 2, y: v.stage.h / 2 };
      const z = Math.min(8, Math.max(0.1, zoom));
      const w = screenToWorld(v, p);
      v.set({ x: w.x - p.x / z, y: w.y - p.y / z, zoom: z });
    },

    trackPage() {
      const { layout, page } = get();
      const v = useView.getState();
      const seen = visibleWorld(v, v.stage);
      const mid = seen.y + seen.h * 0.4;
      let best = page, bestDistance = Infinity;
      const middle = seen.x + seen.w / 2;
      const beside = new Map(layout.groups.map((g) => [g, g.rect ? Math.max(g.rect.x - middle, 0, middle - g.rect.x - g.rect.w) : Infinity]));
      for (const p of layout.placed) {
        const d = Math.hypot(Math.max(p.y - mid, 0, mid - p.y - p.h), layout.groups.length > 1 ? beside.get(groupOf(layout, p.page)!)! : 0);
        if (d < bestDistance - 0.5) { best = p.page; bestDistance = d; }
      }
      // Either page of a spread counts as current, so asking for page 4 shows 4.
      if (rowOf(layout, best).includes(page)) best = page;
      setPage(best);
    },

    commit(changes, key) {
      const { annotations } = get();
      const now = Date.now();
      const record = new Map<Id, Change>();
      for (const change of changes) {
        if ('remove' in change) {
          const before = annotations.get(change.remove);
          if (before) record.set(change.remove, { before, after: null });
        } else {
          record.set(change.id, { before: annotations.get(change.id) ?? null, after: { ...change, updatedAt: now } });
        }
      }
      if (!record.size) { set({ drafts: null }); return; }
      for (const [id, change] of followLinks(annotations, record, get().layout)) record.set(id, change);
      history.record(record, key, now);
      write([...record].map(([id, c]) => [id, c.after]));
    },

    discard(id) {
      history.forget(id);
      write([[id, null]]);
    },

    settleHeight(id, h) {
      const a = get().annotations.get(id);
      if (a && 'h' in a) get().settleSize(id, a.w, h);
    },
    settleSize(id, w, h) {
      const a = get().annotations.get(id);
      if (!a || !('h' in a) || get().drafts || (Math.abs(a.h - h) < 0.5 && Math.abs(a.w - w) < 0.5)) return;
      const next = { ...a, w, h };
      set({ annotations: new Map(get().annotations).set(id, next) });
      saver.queue([[id, next]]);
    },

    undo() { const step = history.undo(); if (step) apply(step); },
    redo() { const step = history.redo(); if (step) apply(step); },
    setDrafts: (drafts) => set({ drafts }),

    select(ids) {
      const selection = new Set(ids);
      const old = get().selection;
      if (selection.size === old.size && [...selection].every((id) => old.has(id)) && !get().textSelection) return;
      set({ selection, textSelection: null });
    },

    edit(id) {
      const { editing, annotations } = get();
      if (editing === id) return;
      set({ editing: id });
      const left = editing ? annotations.get(editing) : undefined;
      // Bring the whole box into view, so nobody types behind a panel.
      const box = id && annotations.get(id) ? worldBounds(annotations.get(id)!, get().layout) : null;
      if (box) {
        const v = useView.getState();
        const seen = visibleWorld(v, v.stage);
        const pad = 24 / v.zoom, foot = 72 / v.zoom;
        const x = Math.min(box.x - pad, Math.max(seen.x, box.x + box.w + pad - seen.w));
        const y = Math.min(box.y - pad, Math.max(seen.y, box.y + box.h + foot - seen.h));
        if (x !== seen.x || y !== seen.y) v.animateTo({ x, y, zoom: v.zoom });
      }
      if (left && ((left.type === 'text' && !left.text.trim()) || (left.type === 'math' && !left.latex.trim()))) get().discard(left.id);
    },

    setTextRange(range) {
      const { text } = get();
      if (!range || !text) { if (get().textSelection) set({ textSelection: null }); return; }
      const { order } = get().layout;
      const quads = rangeQuads(text, range).filter((q) => order.includes(q.page));
      const words = splitByPage(range).filter((r) => order.includes(r.from.page));
      const whole = words.length === range.to.page - range.from.page + 1 ? [range] : words;
      set({ selection: new Set(), textSelection: quads.length ? { range, quads, text: whole.map((r) => rangeText(text, r)).filter(Boolean).join('\n\n') } : null });
    },

    removeSelected() {
      get().commit([...get().selection].map((id) => ({ remove: id })));
    },

    removePages(pages) {
      const { session, layout } = get();
      const going = layout.order.filter((p) => pages.includes(p));
      if (!session || !going.length) return;
      if (going.length === layout.order.length) { useUi.getState().toast('The last page has to stay on the canvas.'); return; }
      get().edit(null);
      changePages([...removedPages(get()), ...going]);
      useUi.getState().toast(`${capital(namePages(session.documents, going))} removed from the canvas`, { action: { label: 'Bring back', run: () => { if (get().session?.workspace.id === session.workspace.id) get().restorePages(going); } } });
    },
    restorePages(pages) {
      const removed = removedPages(get());
      const back = pages ? removed.filter((p) => pages.includes(p)) : removed;
      if (!back.length) return;
      get().edit(null);
      changePages(removed.filter((p) => !back.includes(p)), pages ? back[0] : undefined);
    },

    async addDocument({ id, title, pages }, doc, at) {
      const { session, layout, page } = get();
      if (!session || !pages.length) return;
      const canvas = canvasPages(session.workspace);
      const { mode } = layout;
      const start = Math.max(session.workspace.nextPage ?? 0, session.pages.length);
      session.workspace.nextPage = start + pages.length;
      session.source.keep(id, doc);
      const fresh: AddedPdf = { id, title, start, pages, place: 'right' };
      const place = (by: Point) => ({ ...canvas, added: [...canvas.added, { ...fresh, by: { [mode]: by } }] });
      const rectAt = (by: Point) => {
        const next = place(by);
        return computeLayout(pageSizes(session.paper, next.added), mode, page, new Map(session.workspace.gutters), groupsOf(session.paper, next, mode, page, seen)).groups.at(-1)!.rect!;
      };
      const row = rowRect(layout, page);
      const free = at && !layout.groups.some((g) => g.rect && at.x > g.rect.x && at.x < g.rect.x + g.rect.w && at.y > g.rect.y && at.y < g.rect.y + g.rect.h);
      const home = rectAt({ x: 0, y: 0 });
      // Beside the page being read, or where it was dropped.
      const by = free ? { x: at.x - home.x, y: at.y - home.y } : { x: 0, y: mode === 'single' || !row ? 0 : row.y - home.y };
      get().edit(null);
      changeCanvas(place(by), null);
      const { layout: now } = get();
      const own = rowRect(now, start), beside = rowRect(now, page), { stage } = useView.getState();
      const both = own && beside && stage.w >= 700 ? fit(union([own, beside])!, stage, 'page') : null;
      if (both && both.zoom >= 0.2) useView.getState().animateTo(both); else get().goToPage(start);
    },
    moveDocument(id, by, done) {
      const { session, layout } = get();
      if (!session) return;
      const canvas = canvasPages(session.workspace);
      const { mode } = layout;
      const next = { ...canvas, added: canvas.added.map((d) => (d.id === id ? { ...d, by: { ...d.by, [mode]: by } } : d)) };
      dragFrom ??= canvas;
      setCanvas(next);
      set({ layout: computeLayout(session.pages, mode, get().page, new Map(session.workspace.gutters), groupsOf(session.paper, next, mode, get().page, seen)) });
      if (!done) return;
      history.recordPages({ before: dragFrom, after: next });
      dragFrom = null;
      saveCanvas();
      get().trackPage();
      set(historyFlags());
    },
    placeDocument(id, place) {
      const { session } = get();
      if (!session) return;
      const canvas = canvasPages(session.workspace);
      const it = canvas.added.find((d) => d.id === id);
      if (!it) return;
      const { by: _moved, ...rest } = it;
      changeCanvas({ ...canvas, added: canvas.added.map((d) => (d.id === id ? { ...rest, place } : d)) }, null);
      get().goToPage(groupOf(get().layout, it.start)?.shown ?? it.start);
    },
    removeDocument(id) {
      const { session, annotations } = get();
      if (!session) return;
      const canvas = canvasPages(session.workspace);
      const it = canvas.added.find((d) => d.id === id);
      if (!it) return;
      if (get().layout.order.every((p) => p >= it.start && p < it.start + it.pages.length)) { useUi.getState().toast('The last page has to stay on the canvas.'); return; }
      get().edit(null);
      const own = Array.from({ length: it.pages.length }, (_, i) => it.start + i);
      const going = [...annotations.values()].filter((a) => onCanvas(a, own));
      changeCanvas({ ...canvas, added: canvas.added.filter((d) => d !== it) }, undefined, new Map(going.map((a) => [a.id, { before: a, after: null }])));
      const workspaceId = session.workspace.id;
      useUi.getState().toast(`“${it.title}” removed from the canvas`, { action: { label: 'Bring back', run: () => {
        const now = get().session;
        if (now?.workspace.id !== workspaceId || now.documents.some((d) => d.id === id)) return;
        const then = canvasPages(now.workspace);
        changeCanvas({ ...then, added: [...then.added, it].sort((a, b) => a.start - b.start) }, it.start, new Map(going.map((a) => [a.id, { before: null, after: a }])));
      } } });
    },

    duplicate(ids) {
      const { annotations } = get();
      get().paste([...ids].flatMap((id) => annotations.get(id) ?? []));
    },

    paste(items) {
      const { layout, page, session } = get();
      const now = Date.now();
      const copies = items.filter((a) => isMovable(a) && session).map((a) => {
        const visible = layout.byPage.has(a.page);
        const placed = visible || a.type === 'line' ? a : { ...a, page };
        const copy: Annotation = { ...translate(placed, 14, 14), id: newId(), workspaceId: session!.workspace.id, z: takeZ(), createdAt: now };
        if (copy.type === 'line') { copy.from = { ...copy.from }; copy.to = { ...copy.to }; delete copy.from.bind; delete copy.to.bind; }
        return reanchor(copy, layout);
      });
      if (!copies.length) return;
      get().commit(copies);
      get().select(copies.map((c) => c.id));
    },

    async addWorkspace(name) {
      const { session } = get();
      if (!session) return;
      const workspace = { ...repo.blankWorkspace(session.paper.id, name), layout: get().layout.mode, page: get().page, view: savedView(), gutters: session.workspace.gutters ?? [] };
      await repo.workspaces.put(workspace);
      await get().openPaper(session.paper.id, workspace.id);
    },
    async renameWorkspace(name) {
      const { session } = get();
      if (!session) return;
      const workspace = { ...session.workspace, name };
      await repo.workspaces.update(workspace.id, { name });
      set({ session: { ...session, workspace, workspaces: session.workspaces.map((w) => (w.id === workspace.id ? workspace : w)) } });
    },
    async removeWorkspace() {
      const { session } = get();
      if (!session || session.workspaces.length < 2) return;
      const { id } = session.workspace;
      const next = session.workspaces.find((w) => w.id !== id)!;
      await get().openPaper(session.paper.id, next.id);
      await repo.workspaces.remove(id);
      const now = get().session;
      if (now) set({ session: { ...now, workspaces: now.workspaces.filter((w) => w.id !== id) } });
    },
  };
});

const rowRect = (layout: Layout, page: number): Rect | null => {
  const own = layout.byPage.get(page);
  return own ? union(rowOf(layout, page).flatMap((p) => layout.byPage.get(p) ?? [])) : null;
};

/** Moves line ends tied to items that moved, and unties those whose item was removed. */
export function followLinks(all: ReadonlyMap<Id, Annotation>, changed: Map<Id, Change>, layout: Layout): Map<Id, Change> {
  const out = new Map<Id, Change>();
  for (const stored of all.values()) {
    if (stored.type !== 'line' || (!stored.from.bind && !stored.to.bind)) continue;
    const current = changed.has(stored.id) ? changed.get(stored.id)!.after : stored;
    if (!current || current.type !== 'line') continue;
    let next: LineAnnotation = current;
    for (const side of ['from', 'to'] as const) {
      const end = next[side];
      const change = end.bind ? changed.get(end.bind) : undefined;
      if (!change) continue;
      if (!change.after) {
        const { bind: _gone, ...free } = end;
        next = { ...next, [side]: free };
        continue;
      }
      if (!change.before || changed.has(stored.id) && sameEnd(stored[side], end) === false) continue;
      const a = worldBounds(change.before, layout), b = worldBounds(change.after, layout), p = toWorld(layout, end);
      if (!a || !b || !p) continue;
      const world = {
        x: b.x + (a.w ? (p.x - a.x) / a.w : 0) * b.w,
        y: b.y + (a.h ? (p.y - a.y) / a.h : 0) * b.h,
      };
      if (Math.hypot(world.x - p.x, world.y - p.y) < 0.01) continue;
      const page = layout.byPage.get(end.page)!;
      next = { ...next, [side]: { ...end, x: world.x - page.x, y: world.y - page.y } };
    }
    if (next !== current) out.set(stored.id, { before: stored, after: next });
  }
  return out;
}

const sameEnd = (a: PagePoint, b: PagePoint) => a.page === b.page && a.x === b.x && a.y === b.y;

/** Whether any part of an item is on a page that is still there. */
export const onCanvas = (a: Annotation, order: readonly number[]) => (a.type === 'markup' ? a.quads.some((q) => order.includes(q.page))
  : a.type === 'line' ? order.includes(a.from.page) || order.includes(a.to.page) : order.includes(a.page));

/** Items as they should look right now, with any drag in progress applied. */
export function* visibleItems(s: Pick<WorkspaceState, 'annotations' | 'drafts'>): Generator<Annotation> {
  for (const a of s.annotations.values()) {
    const draft = s.drafts?.get(a.id);
    if (draft === undefined) yield a;
    else if (draft) yield draft;
  }
  if (s.drafts) for (const [id, a] of s.drafts) if (a && !s.annotations.has(id)) yield a;
}

const NONE: readonly number[] = [];
export const removedPages = (s: Pick<WorkspaceState, 'session'>) => s.session?.workspace.removedPages ?? NONE;

/** One range for each page a selection touches. */
const splitByPage = ({ from, to }: TextRange): TextRange[] => Array.from({ length: to.page - from.page + 1 }, (_, i) => {
  const page = from.page + i;
  return { from: page === from.page ? from : { page, index: 0 }, to: page === to.page ? to : { page, index: Number.MAX_SAFE_INTEGER } };
});

/** Grows a selection to whole words, sentences or sections, without leaving the PDF it is in. */
export function expandInDocument(range: TextRange, unit: Granularity | 'word'): TextRange {
  const { text, layout } = useWorkspace.getState();
  const group = groupOf(layout, range.from.page);
  if (!text || !group) return range;
  const end = group.start + group.count;
  return expandRange({ ...text, pages: text.pages.slice(0, end), headings: text.headings.filter((h) => h.page >= group.start && h.page < end) }, range, unit, group.start);
}

const NO_DOCUMENTS: readonly CanvasDocument[] = [];
export const documents = (s: Pick<WorkspaceState, 'session'>) => s.session?.documents ?? NO_DOCUMENTS;
