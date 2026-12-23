import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { samplePaper, toBuffer } from './setup';
import type { Annotation, Id } from '../src/model/types';
import { computeLayout, mainGroup, rowOf, shownPages } from '../src/canvas/layout';
import { spreadGutters } from '../src/annotations/geometry';
import { db } from '../src/db/database';
import { exportPdf } from '../src/export/pdf';
import { openPdf } from '../src/pdf/pdfjs';
import { useFind } from '../src/pdf/find';
import { useLibrary } from '../src/store/library';
import { useUi } from '../src/store/ui';
import { useView } from '../src/store/view';
import { removedPages, useWorkspace } from '../src/store/workspace';
import { listPages, parsePages } from '../src/ui/pageRanges';
import { turn } from '../src/ui/keyboard';

const w = () => useWorkspace.getState();
const left = (order: number[]) => [mainGroup(order, 5, 1)];
const sizes = Array.from({ length: 5 }, () => ({ w: 600, h: 800 }));
const note = (id: string, page: number, x = 640): Annotation => ({ id, workspaceId: w().session!.workspace.id, type: 'note', kind: 'note', page, z: 1, x, y: 40, w: 190, h: 80, color: '#fff', opacity: 1, text: id, createdAt: 1, updatedAt: 1 });

describe('laying out what is left', () => {
  it('closes the gap in every view', () => {
    const order = shownPages(5, [1, 2]);
    expect(computeLayout(sizes, 'continuous', 0, undefined, left(order)).placed.map((p) => [p.page, p.y])).toEqual([[0, 0], [3, 844], [4, 1688]]);
    const spread = computeLayout(sizes, 'double', 0, undefined, left(order));
    expect([0, 3, 4].map((p) => rowOf(spread, p))).toEqual([[0, 3], [0, 3], [4]]);
    expect(spread.byPage.get(3)!.x).toBeGreaterThan(0);
    expect(computeLayout(sizes, 'single', 1, undefined, left(order)).placed).toEqual([]);
  });
  it('never leaves an empty canvas, whatever was saved', () => {
    expect(shownPages(2, [0, 1])).toEqual([0, 1]);
    expect(shownPages(2, [7])).toEqual([0, 1]);
  });
  it('makes room between the pages that now sit together', () => {
    const items = [{ type: 'note', page: 3, x: -200, y: 0, w: 190, h: 80 }] as unknown as Annotation[];
    expect([...spreadGutters(items, sizes, [0, 3, 4])]).toEqual([[0, 228]]);
  });
});

it('reads and writes page lists', () => {
  expect(parsePages('3, 8-10', 12)).toEqual([2, 7, 8, 9]);
  expect(parsePages('2 – 4  7', 12)).toEqual([1, 2, 3, 6]);
  for (const bad of ['', '0', '13', '5-3', 'x', '1,x']) expect(parsePages(bad, 12)).toBeNull();
  expect(listPages([0, 2, 3, 7, 8, 9])).toBe('1, 3, 4, 8–10');
});

describe('removing pages from a paper', () => {
  let paperId: Id;
  beforeEach(async () => {
    useView.getState().setStage({ w: 1200, h: 800 });
    await useLibrary.getState().load();
    const [paper] = await useLibrary.getState().importFiles([new File([await samplePaper()], 's.pdf', { type: 'application/pdf' })]);
    paperId = paper!.id;
    await w().openPaper(paperId);
    await vi.waitFor(() => expect(w().text).not.toBeNull(), { timeout: 10_000 });
  });
  afterEach(async () => {
    await w().goHome();
    await Promise.all(db.tables.map((t) => t.clear()));
    useLibrary.setState({ papers: [] });
    useWorkspace.setState({ tabs: [] });
    useUi.setState({ toasts: [] });
  });

  it('takes a page off, keeps its notes, and undoes and redoes in step with other changes', () => {
    w().commit([note('a', 1), note('b', 3)]);
    w().select(['a']);
    w().removePages([1]);
    expect(w().layout.order).toEqual([0, 2, 3, 4, 5]);
    expect(w().selection.size).toBe(0);
    expect(w().annotations.size).toBe(2);
    w().commit([note('c', 2)]);
    w().undo();
    expect(w().annotations.has('c')).toBe(false);
    expect(removedPages(w())).toEqual([1]);
    w().undo();
    expect(removedPages(w())).toEqual([]);
    expect(w().page).toBe(1);
    w().undo();
    expect(w().annotations.size).toBe(0);
    w().redo(); w().redo();
    expect(w().annotations.size).toBe(2);
    expect(removedPages(w())).toEqual([1]);
  });

  it('keeps the page being read where it is on screen', () => {
    w().goToPage(3, { animate: false });
    const top = () => (w().layout.byPage.get(3)!.y - useView.getState().y) * useView.getState().zoom;
    const before = top();
    w().removePages([0, 1]);
    expect(w().page).toBe(3);
    expect(top()).toBeCloseTo(before);
    w().removePages([3]);
    expect(w().page).toBe(4);
  });

  it('is still so after closing and opening, and a new workspace has every page', async () => {
    w().commit([note('a', 1)]);
    w().removePages([1, 5]);
    await w().closePaper(paperId);
    await w().openPaper(paperId);
    expect(w().layout.order).toEqual([0, 2, 3, 4]);
    expect(w().annotations.has('a')).toBe(true);
    const first = w().session!.workspace.id;
    await w().addWorkspace('Second');
    expect(w().layout.order).toHaveLength(6);
    await w().openPaper(paperId, first);
    w().restorePages();
    expect(w().layout.order).toHaveLength(6);
    await w().flushAll();
    expect((await db.workspaces.get(first))!.removedPages).toEqual([]);
  });

  it('opens workspaces saved before pages could be removed', async () => {
    const { id } = w().session!.workspace;
    await w().closePaper(paperId);
    await db.workspaces.where({ id }).modify((s) => { delete s.removedPages; });
    await w().openPaper(paperId);
    expect(w().layout.order).toHaveLength(6);
  });

  it('turns pages past the gap, in every view', () => {
    w().removePages([1, 2]);
    for (const [mode, next] of [['single', 3], ['continuous', 3], ['double', 4]] as const) {
      w().setLayout(mode);
      w().goToPage(0, { animate: false });
      expect(turn(-1)).toBe(0);
      w().goToPage(turn(1), { animate: false });
      expect(w().page).toBe(next);
    }
    w().setLayout('single');
    w().goToPage(3);
    w().removePages([3]);
    expect(w().page).toBe(4);
    expect(w().layout.placed.map((p) => p.page)).toEqual([4]);
  });

  it('offers a removed page back instead of going to it, and keeps the last one', () => {
    w().removePages([1]);
    useUi.setState({ toasts: [] });
    w().jumpTo([{ page: 1, x: 0, y: 0, w: 10, h: 10 }]);
    expect(w().page).toBe(0);
    useUi.getState().toasts[0]!.action!.run();
    expect(w().layout.order).toContain(1);
    expect(w().page).toBe(1);
    w().removePages([0, 1, 2, 3, 4]);
    w().removePages([5]);
    expect(w().layout.order).toEqual([5]);
  });

  it('leaves removed pages out of find and of selected text', () => {
    useFind.getState().search('Section');
    const all = useFind.getState().hits.length;
    w().removePages([1]);
    useFind.getState().refresh();
    expect(useFind.getState().hits.length).toBe(all - 1);
    useFind.getState().clear();
    const { pages } = w().text!;
    w().setTextRange({ from: { page: 0, index: 0 }, to: { page: 2, index: pages[2]!.text.length } });
    expect(w().textSelection!.text).toContain('on page 3');
    expect(w().textSelection!.text).not.toContain('on page 2');
    expect(new Set(w().textSelection!.quads.map((q) => q.page))).toEqual(new Set([0, 2]));
  });

  it('leaves removed pages out of the exported PDF, and the stored one alone', async () => {
    const { paper, doc } = w().session!;
    const data = (await db.files.get(paperId))!.data;
    const size = data.byteLength;
    const out = await exportPdf({ data, doc, paper, annotations: [note('a', 3)] }, { flatten: false, margins: true, leaveOut: [1, 2] });
    const copy = await openPdf(toBuffer(out));
    expect(copy.numPages).toBe(4);
    const second = await copy.getPage(2);
    expect((await second.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ')).toContain('on page 4');
    expect(await second.getAnnotations()).toHaveLength(1);
    expect((await db.files.get(paperId))!.data.byteLength).toBe(size);
  });
});
