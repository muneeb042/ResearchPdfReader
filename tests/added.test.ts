import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { samplePaper, toBuffer } from './setup';
import { LibraryFolder } from '../electron/folder';
import { db } from '../src/db/database';
import { assets } from '../src/db/repository';
import { addPdf, placePicture } from '../src/canvas/addToCanvas';
import { CanvasController } from '../src/canvas/controller';
import { jpegOrientation } from '../src/canvas/picture';
import { groupOf, type PlacedGroup } from '../src/canvas/layout';
import { makeBackup, restoreBackup } from '../src/export/backup';
import { exportMarkdown } from '../src/export/markdown';
import { exportPdf } from '../src/export/pdf';
import type { Annotation, Id, LayoutMode } from '../src/model/types';
import { openPdf } from '../src/pdf/pdfjs';
import { flushFolder, recoverFromFolder, watchForFolder } from '../src/platform/folder';
import { useShell } from '../src/platform/shell';
import { useLibrary } from '../src/store/library';
import { namePages, pageName } from '../src/store/documents';
import { useUi } from '../src/store/ui';
import { useView } from '../src/store/view';
import { expandInDocument, removedPages, useWorkspace } from '../src/store/workspace';
import { rangeText } from '../src/pdf/text';
import { turn } from '../src/ui/keyboard';

const w = () => useWorkspace.getState();
const note = (id: string, page: number): Annotation => ({ id, workspaceId: w().session!.workspace.id, type: 'note', kind: 'note', page, z: 1, x: 640, y: 40, w: 190, h: 80, color: '#fff', opacity: 1, text: id, createdAt: 1, updatedAt: 1 });
const rects = () => w().layout.groups.map((g) => g.rect!);
const added = () => w().layout.groups.at(-1) as PlacedGroup;
const apart = () => { const [a, b] = rects(); return a!.x + a!.w <= b!.x || b!.x + b!.w <= a!.x || a!.y + a!.h <= b!.y || b!.y + b!.h <= a!.y; };
const picture = () => { const c = createCanvas(400, 200); const x = c.getContext('2d'); x.fillStyle = '#c0392b'; x.fillRect(0, 0, 400, 200); return toBuffer(c.toBuffer('image/png')); };
const allRead = () => vi.waitFor(() => expect(w().session!.documents.every((d) => w().text?.pages[d.start])).toBe(true), { timeout: 10_000 });

let paperId: Id;
beforeEach(async () => {
  useView.getState().setStage({ w: 1400, h: 900 });
  await useLibrary.getState().load();
  const [paper] = await useLibrary.getState().importFiles([new File([await samplePaper()], 's.pdf', { type: 'application/pdf' })]);
  paperId = paper!.id;
  await w().openPaper(paperId);
  await allRead();
});
afterEach(async () => {
  await w().goHome();
  await Promise.all(db.tables.map((t) => t.clear()));
  useLibrary.setState({ papers: [] });
  useWorkspace.setState({ tabs: [] });
  useUi.setState({ toasts: [] });
});

describe('another PDF on the canvas', () => {
  it('goes beside the page being read, in every view, and never over the paper', async () => {
    for (const mode of ['continuous', 'double', 'single'] as LayoutMode[]) {
      w().setLayout(mode);
      w().goToPage(2, { animate: false });
      await addPdf(await samplePaper(3), 'extra.pdf');
      expect(added().rect!.x).toBeGreaterThan(rects()[0]!.x + rects()[0]!.w);
      expect(w().layout.byPage.get(added().start)!.y).toBeCloseTo(w().layout.byPage.get(2)!.y);
      for (const other of ['continuous', 'double', 'single'] as LayoutMode[]) { w().setLayout(other); expect(apart(), `${mode} then ${other}`).toBe(true); }
      w().setLayout(mode);
      w().undo();
      expect(w().layout.groups).toHaveLength(1);
      expect(w().page).toBe(2);
    }
  });

  it('can go left, below, or anywhere it is dragged, and comes back there', async () => {
    await addPdf(await samplePaper(2), 'extra.pdf');
    const id = added().id!;
    w().placeDocument(id, 'left');
    expect(added().rect!.x + added().rect!.w).toBeLessThan(rects()[0]!.x);
    w().placeDocument(id, 'below');
    expect(added().rect!.y).toBeGreaterThan(rects()[0]!.y + rects()[0]!.h);
    const before = added().rect!;
    w().moveDocument(id, { x: 30, y: 10 }, false);
    w().moveDocument(id, { x: 900, y: -500 }, true);
    expect(added().rect).toMatchObject({ x: before.x + 900, y: before.y - 500 });
    w().undo();
    expect(added().rect).toEqual(before);
    w().redo();
    const after = added().rect;
    await w().closePaper(paperId);
    await w().openPaper(paperId);
    expect(added().rect).toEqual(after);
    expect((await w().session!.source.getPage(added().start + 2)).pageNumber).toBe(2);
  });

  it('lands where it was dropped', async () => {
    await addPdf(await samplePaper(2), 'extra.pdf', { at: { x: -2500, y: 300 } });
    expect(added().rect).toMatchObject({ x: -2500, y: 300 });
  });

  it('keeps its own page numbers, text and ends', async () => {
    await addPdf(await samplePaper(3), 'extra.pdf');
    await allRead();
    const { documents } = w().session!;
    expect([pageName(documents, 1), pageName(documents, 7)]).toEqual(['page 2', 'page 2 of “A Sample Paper on Token Pruning”']);
    expect(namePages(documents, [0, 1, 6])).toBe('pages 1, 2 and page 1 of “A Sample Paper on Token Pruning”');
    w().goToPage(5, { animate: false });
    expect(turn(1)).toBe(5);
    w().goToPage(6, { animate: false });
    expect([turn(-1), turn(1)]).toEqual([6, 7]);
    const start = w().text!.pages[6]!;
    const range = expandInDocument({ from: { page: 6, index: 40 }, to: { page: 6, index: 60 } }, 'sentence');
    expect(range.from.page).toBe(6);
    expect(start.page).toBe(6);
    expect(rangeText(w().text!, range).length).toBeGreaterThan(10);
    // Undoing, then adding something else, never hands old page numbers to a new PDF.
    w().undo();
    await addPdf(await samplePaper(1), 'other.pdf');
    expect(added().start).toBe(9);
  });

  it('takes its notes along when it goes, and brings them back', async () => {
    await addPdf(await samplePaper(3), 'extra.pdf');
    w().commit([note('mine', 1), note('its', 7)]);
    const { id } = added();
    w().removeDocument(id!);
    expect([...w().annotations.keys()]).toEqual(['mine']);
    useUi.getState().toasts.at(-1)!.action!.run();
    expect([...w().annotations.keys()].sort()).toEqual(['its', 'mine']);
    w().undo(); w().undo();
    expect(w().annotations.size).toBe(2);
    await vi.waitFor(async () => expect((await db.workspaces.get(w().session!.workspace.id))!.added).toHaveLength(1));
    w().removePages([7]);
    expect(added().order).toEqual([6, 8]);
    w().removePages([0, 1, 2, 3, 4, 5]);
    expect(w().layout.order).toEqual([6, 8]);
    w().removeDocument(id!);
    expect(w().layout.groups).toHaveLength(2);
    w().restorePages();
    expect(removedPages(w())).toEqual([]);
  });

  it('is exported after the paper, with notes and pictures on the right pages', async () => {
    await addPdf(await samplePaper(3), 'extra.pdf');
    await allRead();
    w().commit([note('mine', 1), note('its', 7)]);
    const at = w().layout.byPage.get(8)!;
    await placePicture({ data: picture(), type: 'image/png', w: 400, h: 200 }, 'plot.png', { x: at.x + 300, y: at.y + 300 });
    const image = [...w().annotations.values()].find((a) => a.type === 'image')!;
    expect(image).toMatchObject({ page: 8, w: 300, h: 150 });
    w().removePages([0]);
    const { session, annotations, text } = w();
    const extra = await Promise.all(session!.workspace.added!.map(async (d) => ({ ...d, data: (await assets.get(d.id))!.data })));
    const file = await assets.get(image.type === 'image' ? image.asset : '');
    for (const flatten of [false, true]) {
      const bytes = await exportPdf({ data: (await db.files.get(paperId))!.data, doc: session!.source, paper: session!.paper, annotations: [...annotations.values()], added: extra, pictures: new Map([[file!.id, file!]]) }, { flatten, margins: true, leaveOut: [0] });
      const out = await openPdf(toBuffer(bytes));
      expect(out.numPages).toBe(8);
      const widths = await Promise.all([1, 2, 7, 8].map(async (n) => Math.round((await out.getPage(n)).getViewport({ scale: 1 }).width)));
      expect(widths[1]).toBe(612);
      expect(widths[0]).toBeGreaterThan(700);
      expect(widths[2]).toBeGreaterThan(700);
      const last = await out.getPage(8);
      const view = last.getViewport({ scale: 1 });
      const canvas = createCanvas(view.width, view.height);
      await last.render({ canvas: canvas as never, canvasContext: canvas.getContext('2d') as never, viewport: view }).promise;
      expect([...canvas.getContext('2d').getImageData(300, 300, 1, 1).data].slice(0, 3)).toEqual([192, 57, 43]);
      expect((await last.getAnnotations()).length).toBe(flatten ? 0 : 1);
    }
    const md = exportMarkdown({ paper: session!.paper, workspace: '', annotations: [...annotations.values()], text, added: session!.workspace.added! });
    expect(md).toMatch(/## Notes\n[^]*\(p\. 2\): mine[^]*## Notes on A Sample Paper[^]*\(p\. 2\): its/);
  });
});

describe('pictures', () => {
  const place = () => placePicture({ data: picture(), type: 'image/png', w: 400, h: 200 }, 'plot.png', { x: 0, y: 300 });
  const it1 = () => [...w().annotations.values()].find((a) => a.type === 'image')! as Extract<Annotation, { type: 'image' }>;

  it('move, resize in proportion, delete and undo like anything else', async () => {
    await place();
    const c = new CanvasController(() => ({ left: 0, top: 0 }));
    const v = () => useView.getState();
    v().set({ x: -700, y: 0, zoom: 1 });
    const start = it1();
    const page = w().layout.byPage.get(0)!;
    const at = (x: number, y: number, buttons = 1) => ({ pointerId: 1, pointerType: 'mouse', clientX: page.x + x + 700, clientY: page.y + y, button: 0, buttons, pressure: 0.5, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, timeStamp: Date.now() });
    c.down(at(start.x + 50, start.y + 50)); c.move(at(start.x + 80, start.y + 90)); c.up(at(start.x + 80, start.y + 90, 0));
    expect(it1()).toMatchObject({ x: start.x + 30, y: start.y + 40, w: 300 });
    const m = it1();
    c.down(at(m.x + m.w, m.y + m.h)); c.move(at(m.x + m.w + 100, m.y + m.h + 10)); c.up(at(m.x + m.w + 100, m.y + m.h + 10, 0));
    expect(it1().w).toBeGreaterThan(300);
    expect(it1().w / it1().h).toBeCloseTo(2);
    w().undo(); w().undo();
    expect(it1()).toMatchObject({ x: start.x, y: start.y, w: 300 });
    w().select([start.id]); w().removeSelected();
    expect(it1()).toBeUndefined();
    w().undo();
    expect(it1().id).toBe(start.id);
  });

  it('keeps files in use, and clears ones nothing uses after a day', async () => {
    await place();
    await vi.waitFor(async () => expect(await db.annotations.count()).toBe(1));
    await db.assets.put({ ...(await db.assets.toArray())[0]!, id: 'unused' });
    await db.assets.toCollection().modify({ addedAt: Date.now() - 2 * 86_400_000 });
    await assets.tidy(paperId);
    expect((await db.assets.toArray()).map((a) => a.id)).toEqual([it1().asset]);
    await useLibrary.getState().trash(paperId);
    await useLibrary.getState().destroy(paperId);
    expect(await db.assets.count()).toBe(0);
  });

  it('reads the rotation of a photo', () => {
    const tag = [0xff, 0xd8, 0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
    expect(jpegOrientation(new Uint8Array(tag).buffer)).toBe(6);
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 4, 0, 0]).buffer)).toBe(1);
  });
});

describe('copies outside the browser', () => {
  const fill = async () => {
    await addPdf(await samplePaper(2), 'extra: one.pdf');
    await placePicture({ data: picture(), type: 'image/png', w: 400, h: 200 }, 'plot.png', { x: 0, y: 300 });
    await vi.waitFor(async () => expect(await db.annotations.count()).toBe(1));
  };
  const same = async () => {
    await w().openPaper(paperId);
    expect(w().layout.groups).toHaveLength(2);
    expect((await w().session!.source.getPage(8)).pageNumber).toBe(2);
    const a = [...w().annotations.values()][0]!;
    expect((await assets.get(a.type === 'image' ? a.asset : ''))!.data.byteLength).toBe(picture().byteLength);
  };
  const wipe = async () => { await w().goHome(); await Promise.all(db.tables.map((t) => t.clear())); await useLibrary.getState().load(); };

  it('a backup holds them', async () => {
    await fill();
    await w().flushAll();
    const backup = await makeBackup();
    await wipe();
    await restoreBackup(backup);
    await useLibrary.getState().load();
    await same();
  });

  it('the library folder holds them as ordinary files, and drops them when they go', async () => {
    const home = await mkdtemp(join(tmpdir(), 'marginalia-'));
    const folder = new LibraryFolder(join(home, 'library'), (path) => rm(path, { recursive: true }));
    let moved = false;
    Object.assign(document, { addEventListener: () => {} });
    useShell({ kind: 'desktop', folderName: 'x', list: () => folder.list(), write: (id, title, files) => folder.write(id, title, files), read: (id) => folder.read(id), remove: async (id) => { if (!moved) await folder.remove(id); } });
    try {
      await watchForFolder();
      await fill();
      await flushFolder();
      const names = async () => (await readdir(join((await folder.find(paperId))!, 'added'))).sort();
      expect(await names()).toEqual([expect.stringMatching(/^extra one \(.+\)\.pdf$/), expect.stringMatching(/^plot \(.+\)\.png$/)]);
      w().undo();
      await vi.waitFor(async () => expect(await db.annotations.count()).toBe(0));
      w().session!.workspace.page = 0; w().setLayout('double');
      await flushFolder();
      expect(await names()).toHaveLength(1);
      w().redo();
      await vi.waitFor(async () => expect(await db.annotations.count()).toBe(1));
      await flushFolder();
      expect(await names()).toHaveLength(2);
      useShell(null);
      moved = true;
      const s = { kind: 'desktop' as const, folderName: 'x', list: () => folder.list(), write: async () => {}, read: (id: string) => folder.read(id), remove: async () => {} };
      await wipe();
      useShell(s);
      expect(await recoverFromFolder()).toBe(1);
      await useLibrary.getState().load();
      await same();
    } finally { useShell(null); await rm(home, { recursive: true, force: true }); }
  });
});

it('opens a workspace saved before other PDFs could be added', async () => {
  const id = w().session!.workspace.id;
  await w().closePaper(paperId);
  await db.workspaces.where({ id }).modify((x) => { delete x.added; delete x.nextPage; delete x.seen; });
  await w().openPaper(paperId);
  expect(w().layout.groups).toHaveLength(1);
  expect(groupOf(w().layout, 3)?.count).toBe(6);
});
