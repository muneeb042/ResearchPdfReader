import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { samplePaper } from './setup';
import type { Annotation, Id } from '../src/model/types';
import { CanvasController, type PointerInput } from '../src/canvas/controller';
import { toWorld } from '../src/canvas/layout';
import { worldToScreen } from '../src/canvas/viewport';
import { db } from '../src/db/database';
import { useLibrary } from '../src/store/library';
import { useTools, defaultStyles } from '../src/store/tools';
import { useView } from '../src/store/view';
import { useWorkspace } from '../src/store/workspace';
import { rangeQuads } from '../src/pdf/text';
import { start } from '../src/startup';
import { worldBounds } from '../src/annotations/geometry';

/** Drives the real controller, stores and database, with only the DOM left out. */
let controller: CanvasController;
let paperId: Id;
let clock = 0;
const w = () => useWorkspace.getState();
const items = () => [...w().annotations.values()];
const only = <T extends Annotation['type']>(type: T) => items().find((a) => a.type === type) as Annotation & { type: T };

const event = (x: number, y: number, extra: Partial<PointerInput> = {}): PointerInput => ({
  pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y, button: 0, buttons: 1, pressure: 0.5,
  shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, timeStamp: (clock += 16), ...extra,
});
/** Screen position of a point on a page. */
const on = (page: number, x: number, y: number) => worldToScreen(useView.getState(), toWorld(w().layout, { page, x, y })!);
const drag = (from: { x: number; y: number }, to: { x: number; y: number }, extra: Partial<PointerInput> = {}, steps = 8) => {
  controller.down(event(from.x, from.y, extra));
  for (let i = 1; i <= steps; i++) controller.move(event(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, extra));
  controller.up(event(to.x, to.y, extra));
};
const click = (p: { x: number; y: number }, extra: Partial<PointerInput> = {}) => { clock += 1000; drag(p, p, extra, 0); };
const textReady = () => vi.waitFor(() => expect(w().text).not.toBeNull(), { timeout: 10_000 });

beforeEach(async () => {
  useTools.setState({ tool: 'select', styles: defaultStyles, penSeen: false, finger: 'auto' });
  useView.getState().setStage({ w: 1200, h: 800 });
  controller = new CanvasController(() => ({ left: 0, top: 0 }));
  await useLibrary.getState().load();
  const [paper] = await useLibrary.getState().importFiles([new File([await samplePaper()], 'sample.pdf', { type: 'application/pdf' })]);
  paperId = paper!.id;
  await w().openPaper(paperId);
  await textReady();
});
afterEach(async () => {
  await w().goHome();
  await Promise.all(db.tables.map((t) => t.clear()));
  useLibrary.setState({ papers: [] });
  useWorkspace.setState({ tabs: [] });
});

describe('the main reading flow', () => {
  it('imports, shows two pages, highlights, writes, and restores everything', async () => {
    w().setLayout('double');
    expect(w().layout.byPage.get(1)!.x).toBeGreaterThan(w().layout.byPage.get(0)!.x + 612);

    const quadLine = w().text!.pages[0]!.lines.find((l) => w().text!.pages[0]!.text.slice(l.start).startsWith('Paragraph 1'))!;
    useTools.getState().setTool('markup');
    drag(on(0, quadLine.x + 1, quadLine.y + 5), on(0, quadLine.x + quadLine.w - 2, quadLine.y + 17));
    expect(only('markup').text).toMatch(/^Paragraph 1 of column 1/);

    useTools.getState().setTool('pen');
    drag(on(1, 100, 300), on(1, 200, 340));
    drag(on(0, -80, 200), on(0, -30, 240));
    const [onPage, inMargin] = items().filter((a) => a.type === 'ink');
    expect(onPage!.page).toBe(1);
    expect(inMargin!.page).toBe(0);
    expect((inMargin as Annotation & { type: 'ink' }).points[0]).toBeLessThan(0);

    useTools.getState().setTool('note');
    click(on(1, 700, 100));
    expect(w().editing).toBe(only('note').id);
    w().commit([{ ...only('note'), text: 'Is this robust?' }], 'text');
    w().edit(null);

    useView.getState().set({ x: -321.5, y: 133.25, zoom: 1.37 });
    const before = structuredClone(items());
    const view = { x: useView.getState().x, y: useView.getState().y, zoom: useView.getState().zoom };
    await w().flushAll();

    // Close the app: nothing survives but the database.
    await w().goHome();
    await db.settings.put({ key: 'tabs', value: { tabs: [paperId], active: paperId } });
    useLibrary.setState({ papers: [], ready: false });
    useWorkspace.setState({ tabs: [] });
    useView.setState({ x: 0, y: 0, zoom: 1 });
    await start();

    expect(w().phase.kind).toBe('open');
    expect(w().layout.mode).toBe('double');
    const byId = (list: Annotation[]) => [...list].sort((a, b) => a.id.localeCompare(b.id));
    expect(byId(items())).toEqual(byId(before));
    expect(useView.getState().x).toBeCloseTo(view.x, 6);
    expect(useView.getState().y).toBeCloseTo(view.y, 6);
    expect(useView.getState().zoom).toBe(view.zoom);
  });
});

describe('alignment', () => {
  it('keeps items at the same spot of their page in every layout and zoom', () => {
    useTools.getState().setTool('pen');
    drag(on(0, 120, 200), on(0, 260, 210));
    const stroke = only('ink');
    for (const mode of ['double', 'single', 'continuous'] as const) {
      w().setLayout(mode);
      for (const zoom of [0.3, 1, 4.2]) {
        w().zoomTo(zoom);
        const page = w().layout.byPage.get(0)!;
        const b = worldBounds(w().annotations.get(stroke.id)!, w().layout)!;
        expect(b.x - page.x).toBeCloseTo(120 - stroke.width / 2, 0);
        expect(b.y - page.y).toBeCloseTo(200 - stroke.width / 2, 0);
      }
    }
  });
  it('opens the gap of a spread when a left page has notes in its right margin', () => {
    useTools.getState().setTool('note');
    useView.getState().set({ x: -300, y: 0, zoom: 1 });
    click(on(0, 660, 100));
    const note = only('note');
    expect(note.x).toBeGreaterThan(612);
    w().setLayout('double');
    const b = worldBounds(note, w().layout)!;
    expect(b.x + b.w).toBeLessThanOrEqual(w().layout.byPage.get(1)!.x);
  });
  it('draws straight through a zoomed view at the right place', () => {
    w().zoomTo(3, { x: 600, y: 400 });
    useTools.getState().setTool('pen');
    const a = on(0, 200, 150);
    drag(a, { x: a.x + 90, y: a.y });
    const p = only('ink').points;
    expect(p[0]).toBeCloseTo(200, 1);
    expect(p.at(-3)! - p[0]!).toBeCloseTo(30, 1);
  });
});

describe('editing', () => {
  const shape = (kind: 'rect' | 'arrow', from: [number, number], to: [number, number]) => {
    useTools.getState().setStyle('shape', { kind });
    useTools.getState().setTool('shape');
    drag(on(0, ...from), on(0, ...to));
    useTools.getState().setTool('select');
  };
  it('moves, resizes, deletes, and undoes and redoes each step', () => {
    shape('rect', [100, 400], [200, 460]);
    const start = only('shape');
    drag(on(0, 100, 430), on(0, 150, 480));
    expect(only('shape').x).toBeCloseTo(start.x + 50, 1);
    const moved = only('shape');
    drag(on(0, moved.x + moved.w, moved.y + moved.h), on(0, moved.x + moved.w + 40, moved.y + moved.h + 20));
    expect(only('shape').w).toBeCloseTo(moved.w + 40, 0);
    w().removeSelected();
    expect(items()).toHaveLength(0);
    w().undo(); w().undo(); w().undo();
    expect(only('shape')).toMatchObject({ x: start.x, y: start.y, w: start.w });
    w().undo();
    expect(items()).toHaveLength(0);
    for (let i = 0; i < 4; i++) w().redo();
    expect(items()).toHaveLength(0);
    expect(w().canRedo).toBe(false);
  });
  it('keeps an arrow tied to the note it points at', () => {
    useTools.getState().setTool('note');
    useView.getState().set({ x: -320, y: -20, zoom: 1 });
    click(on(0, 650, 80));
    w().edit(null);
    const note = only('note');
    shape('arrow', [300, 300], [note.x + 10, note.y + 20]);
    const arrow = only('line');
    expect(arrow.to.bind).toBe(note.id);
    drag(on(0, note.x + 60, note.y + 50), on(0, note.x + 60, note.y + 150));
    expect(only('line').to.y).toBeCloseTo(arrow.to.y + 100, 0);
    expect(only('line').from).toEqual(arrow.from);
    w().undo();
    expect(only('line').to.y).toBeCloseTo(arrow.to.y, 3);
  });
  it('erases whole strokes, or just the part it touches', () => {
    useTools.getState().setTool('pen');
    drag(on(0, 100, 600), on(0, 300, 600), {}, 20);
    useTools.getState().setStyle('eraser', { mode: 'partial', size: 12 });
    useTools.getState().setTool('eraser');
    drag(on(0, 200, 585), on(0, 200, 615));
    expect(items()).toHaveLength(2);
    useTools.getState().setStyle('eraser', { mode: 'stroke' });
    drag(on(0, 120, 585), on(0, 120, 615));
    expect(items()).toHaveLength(1);
    w().undo(); w().undo();
    expect(items()).toHaveLength(1);
    expect(only('ink').points.length).toBeGreaterThan(30);
  });
  it('selects with a box, moves the group, and anchors items to the page they land on', () => {
    shape('rect', [80, 700], [110, 720]);
    shape('rect', [140, 700], [170, 720]);
    w().fitView('page');
    drag(on(0, -40, 690), on(0, 180, 728));
    expect(w().selection.size).toBe(2);
    drag(on(0, 80, 710), on(1, 80, 100));
    expect(items().every((a) => a.page === 1)).toBe(true);
  });
  it('drops an empty text box without leaving an undo step', () => {
    useTools.getState().setTool('text');
    click(on(0, 100, 760));
    expect(items()).toHaveLength(1);
    w().edit(null);
    expect(items()).toHaveLength(0);
    expect(w().canUndo).toBe(false);
  });
  it('ties a note to the passage clicked', () => {
    const l = w().text!.pages[0]!.lines[4]!;
    useTools.getState().setTool('note');
    click(on(0, l.x + 30, l.y + 5));
    const note = only('note');
    expect(note.anchor).toMatchObject({ page: 0 });
    expect(note.x + note.w <= 0 || note.x >= 612).toBe(true);
  });
});

describe('touch and stylus', () => {
  const touch = (id: number) => ({ pointerId: id, pointerType: 'touch' });
  it('pinches with two fingers and leaves no stroke behind', () => {
    useTools.getState().setTool('pen');
    const zoom = useView.getState().zoom;
    controller.down(event(500, 400, touch(1)));
    controller.move(event(505, 402, touch(1)));
    controller.down(event(700, 400, touch(2)));
    controller.move(event(400, 400, touch(1)));
    controller.move(event(800, 400, touch(2)));
    controller.up(event(400, 400, touch(1)));
    controller.up(event(800, 400, touch(2)));
    expect(useView.getState().zoom / zoom).toBeCloseTo(400 / 195, 1);
    expect(items()).toHaveLength(0);
  });
  it('lets a finger draw until a stylus is used, then pan, and ignores a resting palm', () => {
    useTools.getState().setTool('pen');
    drag(on(0, 100, 100), on(0, 150, 120), touch(1));
    expect(items()).toHaveLength(1);
    const pen = { pointerId: 9, pointerType: 'pen', pressure: 0.8 };
    const a = on(0, 100, 200);
    controller.down(event(a.x, a.y, pen));
    controller.down(event(a.x + 200, a.y + 90, touch(3)));
    controller.move(event(a.x + 230, a.y + 90, touch(3)));
    for (let i = 1; i < 8; i++) controller.move(event(a.x + i * 8, a.y, pen));
    controller.up(event(a.x + 56, a.y, pen));
    controller.up(event(a.x + 230, a.y + 90, touch(3)));
    expect(items()).toHaveLength(2);
    const stroke = items()[1] as Annotation & { type: 'ink' };
    expect(stroke.pressure).toBe(true);
    expect(stroke.points[2]).toBe(0.8);
    const { y } = useView.getState();
    drag({ x: 600, y: 500 }, { x: 600, y: 400 }, touch(4));
    expect(items()).toHaveLength(2);
    expect(useView.getState().y).toBeGreaterThan(y);
  });
  it('erases with the eraser end of the stylus', () => {
    useTools.getState().setTool('pen');
    drag(on(0, 100, 100), on(0, 200, 100));
    drag(on(0, 150, 90), on(0, 150, 110), { pointerId: 9, pointerType: 'pen', button: 5, buttons: 32 });
    expect(items()).toHaveLength(0);
  });
});

describe('safety', () => {
  it('keeps workspaces of one paper apart', async () => {
    useTools.getState().setTool('pen');
    drag(on(0, 100, 100), on(0, 200, 100));
    const first = w().session!.workspace.id;
    await w().addWorkspace('Review');
    expect(items()).toHaveLength(0);
    await w().openPaper(paperId, first);
    expect(items()).toHaveLength(1);
  });
  it('keeps changes in memory and says so when a save fails, then saves them', async () => {
    const put = vi.spyOn(db.annotations, 'bulkPut').mockRejectedValue(Object.assign(new Error(), { name: 'QuotaExceededError' }));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    useTools.getState().setTool('pen');
    drag(on(0, 100, 100), on(0, 200, 100));
    await vi.waitFor(() => expect(w().save.status).toBe('failed'));
    expect(await db.annotations.count()).toBe(0);
    put.mockRestore(); quiet.mockRestore();
    await w().flushAll();
    expect(w().save.status).toBe('saved');
    expect(await db.annotations.count()).toBe(1);
  });
  it('never changes the stored PDF', async () => {
    const before = Buffer.from((await db.files.get(paperId))!.data);
    useTools.getState().setTool('pen');
    drag(on(0, 100, 100), on(0, 200, 100));
    await w().flushAll();
    expect(Buffer.from((await db.files.get(paperId))!.data).equals(before)).toBe(true);
  });
});

it('marks whole words when a drag starts inside one', async () => {
  await textReady();
  useTools.getState().setTool('markup');
  const page = w().text!.pages[0]!;
  const start = page.text.indexOf('pression of visual tokens');
  const quads = rangeQuads(w().text!, { from: { page: 0, index: start + 3 }, to: { page: 0, index: start + 21 } });
  const q = quads[0]!;
  drag(on(0, q.x + 1, q.y + q.h / 2), on(0, q.x + q.w - 1, q.y + q.h / 2));
  expect(only('markup').text).toMatch(/visual tokens$/);
  expect(only('markup').text).not.toMatch(/^ssion/);
});
