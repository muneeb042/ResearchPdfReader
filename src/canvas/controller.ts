import type { Annotation, Id, InkAnnotation, LineAnnotation, LineEnd, PagePoint, Point, Rect } from '../model/types';
import { newId } from '../model/types';
import { useWorkspace, visibleItems, followLinks, takeZ } from '../store/workspace';
import { useTools, fingerDraws, type Tool } from '../store/tools';
import { useView } from '../store/view';
import type { Change } from '../store/history';
import { expandRange, hitText, orderRange, rangeQuads, rangeText, type Granularity, type TextPosition } from '../pdf/text';
import {
  eraseInk, hits, isBox, isMovable, lineWorld, reanchor, resize, topHit, translate, worldBounds,
} from '../annotations/geometry';
import { makeInk, makeLine, makeMarkup, makeMath, makeShape, makeText, noteAt, rectFrom } from '../annotations/create';
import { nearestPage, pageAt, toPage, toWorld, union, type PlacedPage } from './layout';
import { intersects, screenToWorld, zoomAt, type Viewport } from './viewport';
import { HANDLES, handlePoint, type Handle } from './paint';
import { useLive } from './live';

/** The parts of a pointer event the controller reads, so tests can drive it directly. */
export interface PointerInput {
  pointerId: number;
  pointerType: string;
  clientX: number;
  clientY: number;
  button: number;
  buttons: number;
  pressure: number;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  timeStamp: number;
  getCoalescedEvents?(): PointerInput[];
}

type Gesture =
  | { kind: 'pan'; from: Point; view: Viewport; tap: Point | null }
  | { kind: 'pinch'; ids: [number, number]; distance: number; centre: Point; view: Viewport }
  | { kind: 'ink'; ink: InkAnnotation; page: PlacedPage }
  | { kind: 'erase'; drafts: Map<Id, Annotation | null> }
  | { kind: 'shape'; start: Point; item: Annotation & { type: 'shape' }; page: PlacedPage }
  | { kind: 'line'; item: LineAnnotation }
  | { kind: 'move'; start: Point; items: Annotation[]; moved: boolean; editOnTap: Id | null }
  | { kind: 'resize'; handle: Handle; from: Rect; items: Annotation[] }
  | { kind: 'end'; item: LineAnnotation; side: 'from' | 'to' }
  | { kind: 'anchor'; id: Id }
  | { kind: 'marquee'; start: Point; keep: Set<Id> }
  | { kind: 'text'; anchor: TextPosition; unit: Granularity | 'word'; mark: boolean; moved: boolean; startedAt: Point }
  | { kind: 'region'; start: Point; page: PlacedPage }
  | { kind: 'press'; at: Point; timer: ReturnType<typeof setTimeout>; view: Viewport; item: Annotation | null };

const DRAWING: Tool[] = ['pen', 'marker', 'eraser', 'shape', 'region', 'markup'];
const TAP_SLOP = 5;
const round = (n: number) => Math.round(n * 100) / 100;

export interface RegionCapture { page: number; rect: Rect }

/**
 * Turns pointer, wheel and touch input into canvas actions. It holds one gesture at a time
 * and never touches the DOM, which keeps every tool testable without a browser.
 */
export class CanvasController {
  private gesture: Gesture | null = null;
  private pointers = new Map<number, Point & { type: string }>();
  private spaceHeld = false;
  private lastTap = { at: 0, x: 0, y: 0, count: 0 };
  private gestureStart = 0;

  constructor(
    private origin: () => { left: number; top: number },
    private onRegion: (capture: RegionCapture) => void = () => {},
  ) {}

  get active() { return this.gesture !== null; }

  private at(e: { clientX: number; clientY: number }): Point {
    const o = this.origin();
    return { x: e.clientX - o.left, y: e.clientY - o.top };
  }
  private world(e: { clientX: number; clientY: number }) { return screenToWorld(useView.getState(), this.at(e)); }
  private slop(type: string) { return (type === 'touch' ? 12 : 6) / useView.getState().zoom; }

  setSpace(held: boolean) {
    this.spaceHeld = held;
    if (!this.gesture) useLive.setState({ cursor: held ? 'grab' : this.restingCursor() });
  }

  // -------------------------------------------------------------------------------------
  // Pointer down

  down(e: PointerInput) {
    const p = this.at(e);
    const w = useWorkspace.getState();
    if (!w.session) return;
    if (e.pointerType === 'pen') useTools.getState().notePen();
    // A resting palm must not disturb a stylus stroke.
    if (e.pointerType === 'touch' && this.gesture && [...this.pointers.values()].some((q) => q.type === 'pen')) return;
    this.pointers.set(e.pointerId, { ...p, type: e.pointerType });

    if (e.pointerType === 'touch') {
      const touches = [...this.pointers].filter(([, q]) => q.type === 'touch');
      if (touches.length === 2) { this.startPinch([touches[0]!, touches[1]!]); return; }
      if (touches.length > 2) return;
    }
    if (this.gesture) return;
    this.gestureStart = e.timeStamp;
    if (w.editing) w.edit(null);
    this.countTap(e, p);

    const { tool } = useTools.getState();
    const view = this.viewport();
    if (e.button === 1 || this.spaceHeld || tool === 'hand') { this.begin({ kind: 'pan', from: p, view, tap: null }, 'grabbing'); return; }
    if (e.button === 2) return;

    const touchPans = e.pointerType === 'touch' && !fingerDraws(useTools.getState()) && DRAWING.includes(tool);
    if (touchPans) { this.begin({ kind: 'pan', from: p, view, tap: null }); return; }
    // The eraser end of a stylus reports button 5.
    const active: Tool = e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0) ? 'eraser' : tool;
    const world = this.world(e);

    switch (active) {
      case 'pen':
      case 'marker': {
        const at = toPage(w.layout, world);
        const page = at && w.layout.byPage.get(at.page);
        if (!at || !page) return;
        w.select([]);
        const ink = makeInk({ page: at.page, x: round(at.x), y: round(at.y) }, active, this.pressureOf(e));
        this.begin({ kind: 'ink', ink, page });
        useLive.setState({ ink });
        return;
      }
      case 'eraser':
        w.select([]);
        this.begin({ kind: 'erase', drafts: new Map() });
        this.eraseAt(world);
        return;
      case 'shape': return this.startShape(world, e);
      case 'markup': return this.startText(world, true, e);
      case 'region': {
        const page = nearestPage(w.layout, world);
        if (page) this.begin({ kind: 'region', start: world, page });
        return;
      }
      case 'note': {
        const at = toPage(w.layout, world);
        if (!at) return;
        const under = topHit(visibleItems(w), w.layout, world, this.slop(e.pointerType));
        // The gap inside a spread has no room for a note, so it counts as part of the page.
        const inGap = w.layout.mode === 'double' && (at.page % 2 === 0 ? at.x > 0 : at.x < 0) && w.layout.byPage.has(at.page ^ 1);
        noteAt(w.layout, at, inGap || pageAt(w.layout, world) !== null, under?.type === 'markup' ? under : null);
        useTools.getState().setTool('select');
        return;
      }
      case 'text':
      case 'math': {
        const at = toPage(w.layout, world);
        if (!at) return;
        const item = active === 'text' ? makeText(at) : makeMath(at);
        w.commit([item]);
        w.select([item.id]);
        w.edit(item.id);
        useTools.getState().setTool('select');
        return;
      }
      default: return this.startSelect(world, p, e);
    }
  }

  private begin(gesture: Gesture, cursor?: string) {
    this.gesture = gesture;
    useLive.setState({ busy: true, ...(cursor ? { cursor } : {}) });
  }

  private viewport(): Viewport { const { x, y, zoom } = useView.getState(); return { x, y, zoom }; }

  private pressureOf(e: PointerInput): number | null {
    return e.pointerType === 'pen' && e.pressure > 0 ? round(e.pressure) : null;
  }

  private countTap(e: PointerInput, p: Point) {
    const near = Math.hypot(p.x - this.lastTap.x, p.y - this.lastTap.y) < (e.pointerType === 'touch' ? 24 : 6);
    const count = near && e.timeStamp - this.lastTap.at < 420 ? this.lastTap.count + 1 : 1;
    this.lastTap = { at: e.timeStamp, x: p.x, y: p.y, count };
  }

  private startPinch(touches: [[number, Point], [number, Point]]) {
    this.abort();
    const [[a, p], [b, q]] = touches;
    this.begin({
      kind: 'pinch', ids: [a, b], view: this.viewport(),
      distance: Math.max(1, Math.hypot(p.x - q.x, p.y - q.y)), centre: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 },
    });
  }

  private startShape(world: Point, e: PointerInput) {
    const w = useWorkspace.getState();
    const at = toPage(w.layout, world);
    if (!at) return;
    w.select([]);
    const { kind } = useTools.getState().styles.shape;
    if (kind === 'line' || kind === 'arrow') {
      const item = makeLine(this.lineEnd(world, null, e.pointerType) ?? at, kind);
      this.begin({ kind: 'line', item });
    } else {
      this.begin({ kind: 'shape', start: world, item: makeShape(at, kind), page: w.layout.byPage.get(at.page)! });
    }
  }

  /** A line end at a point, tied to a note or highlight when it lands on one. */
  private lineEnd(world: Point, exclude: Id | null, pointerType: string): LineEnd | null {
    const w = useWorkspace.getState();
    const at = toPage(w.layout, world);
    if (!at) return null;
    let bind: Annotation | null = null;
    for (const a of w.annotations.values()) {
      if (a.id === exclude || a.type === 'line' || a.type === 'ink') continue;
      if ((a.type === 'markup' || a.type === 'note' || a.type === 'text' || a.type === 'math' || a.type === 'shape')
        && hits(a, w.layout, world, this.slop(pointerType)) && (!bind || a.z > bind.z)) bind = a;
    }
    return bind ? { ...at, bind: bind.id } : at;
  }

  private startText(world: Point, mark: boolean, e: PointerInput, unit?: Granularity | 'word'): void {
    const w = useWorkspace.getState();
    const page = nearestPage(w.layout, world);
    const text = page && w.text?.pages[page.page];
    if (!page || !text) return;
    const index = hitText(text, { x: world.x - page.x, y: world.y - page.y }, false);
    if (index === null) return;
    const chosen = unit ?? (mark ? useTools.getState().styles.markup.granularity : 'text');
    const byTaps = this.lastTap.count === 2 ? 'word' : this.lastTap.count >= 3 ? 'paragraph' : chosen;
    const gesture: Gesture = {
      kind: 'text', anchor: { page: page.page, index }, unit: chosen === 'text' ? byTaps : chosen, mark, moved: false, startedAt: this.at(e),
    };
    w.select([]);
    this.begin(gesture);
    if (gesture.unit !== 'text') this.extendText(gesture, gesture.anchor);
    else w.setTextRange(null);
  }

  private startSelect(world: Point, p: Point, e: PointerInput) {
    const w = useWorkspace.getState();
    const slop = this.slop(e.pointerType);
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;

    const grip = this.gripAt(world, e.pointerType);
    if (grip && !additive) {
      const items = [...w.selection].flatMap((id) => w.annotations.get(id) ?? []);
      const single = items[0]!;
      if (grip === 'from' || grip === 'to') this.begin({ kind: 'end', item: single as LineAnnotation, side: grip });
      else if (grip === 'anchor') this.begin({ kind: 'anchor', id: single.id });
      else this.begin({ kind: 'resize', handle: grip, from: this.selectionRect()!, items });
      return;
    }

    const hit = topHit(visibleItems(w), w.layout, world, slop);
    const onText = this.textUnder(world);
    // Text under a highlight can still be selected by dragging; a plain click picks the highlight.
    if (hit && !(hit.type === 'markup' && onText && this.lastTap.count > 1)) {
      if (this.lastTap.count === 2 && (hit.type === 'note' || hit.type === 'text' || hit.type === 'math')) {
        w.select([hit.id]);
        w.edit(hit.id);
        return;
      }
      if (e.pointerType === 'touch' && !w.selection.has(hit.id)) {
        // Finger drags scroll unless the item was picked first.
        this.begin({ kind: 'pan', from: p, view: this.viewport(), tap: world });
        return;
      }
      const already = w.selection.has(hit.id);
      if (additive) {
        const next = new Set(w.selection);
        if (already) next.delete(hit.id); else next.add(hit.id);
        w.select(next);
        return;
      }
      if (!already) w.select([hit.id]);
      const items = [...useWorkspace.getState().selection].flatMap((id) => w.annotations.get(id) ?? []).filter(isMovable);
      if (hit.type === 'markup') {
        this.begin({ kind: 'move', start: world, items: [], moved: false, editOnTap: null });
        return;
      }
      this.begin({ kind: 'move', start: world, items, moved: false, editOnTap: already && items.length === 1 && (hit.type === 'note' || hit.type === 'text' || hit.type === 'math') ? hit.id : null });
      return;
    }

    if (e.pointerType === 'touch') {
      // Hold on text to select it; anything else scrolls.
      const view = this.viewport();
      const timer = setTimeout(() => {
        if (this.gesture?.kind !== 'press') return;
        this.gesture = null;
        if (this.textUnder(world)) this.startText(world, false, e, 'word');
      }, 380);
      this.begin({ kind: 'press', at: p, timer, view, item: null });
      if (this.lastTap.count > 1 && onText) { clearTimeout(timer); this.gesture = null; this.startText(world, false, e); }
      return;
    }
    if (onText && !additive) { this.startText(world, false, e); return; }
    if (!additive) w.select([]);
    this.begin({ kind: 'marquee', start: world, keep: additive ? new Set(w.selection) : new Set() });
  }

  private textUnder(world: Point): boolean {
    const w = useWorkspace.getState();
    const page = pageAt(w.layout, world);
    const text = page && w.text?.pages[page.page];
    return !!text && hitText(text, { x: world.x - page.x, y: world.y - page.y }, true) !== null;
  }

  // -------------------------------------------------------------------------------------
  // Pointer move

  move(e: PointerInput) {
    const p = this.at(e);
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { ...p, type: e.pointerType });
    const g = this.gesture;
    if (!g) { this.hover(e); return; }
    if (e.pointerType === 'touch' && g.kind !== 'pinch' && [...this.pointers.values()].some((q) => q.type === 'pen')) return;
    if (g.kind !== 'pinch' && !this.pointers.has(e.pointerId)) return;
    const w = useWorkspace.getState();
    const world = this.world(e);

    switch (g.kind) {
      case 'pan':
        if (g.tap && Math.hypot(p.x - g.from.x, p.y - g.from.y) > TAP_SLOP * 1.6) g.tap = null;
        useView.getState().set({ ...g.view, x: g.view.x - (p.x - g.from.x) / g.view.zoom, y: g.view.y - (p.y - g.from.y) / g.view.zoom });
        return;
      case 'press':
        if (Math.hypot(p.x - g.at.x, p.y - g.at.y) > TAP_SLOP * 1.6) {
          clearTimeout(g.timer);
          this.gesture = { kind: 'pan', from: g.at, view: g.view, tap: null };
          this.move(e);
        }
        return;
      case 'pinch': {
        const [a, b] = g.ids.map((id) => this.pointers.get(id));
        if (!a || !b) return;
        const centre = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const zoomed = zoomAt(g.view, g.centre, g.view.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / g.distance));
        useView.getState().set({
          zoom: zoomed.zoom, x: zoomed.x - (centre.x - g.centre.x) / zoomed.zoom, y: zoomed.y - (centre.y - g.centre.y) / zoomed.zoom,
        });
        return;
      }
      case 'ink': {
        const events = e.getCoalescedEvents?.() ?? [];
        const points = g.ink.points.slice();
        for (const step of events.length ? events : [e]) {
          const s = this.world(step);
          const x = round(s.x - g.page.x), y = round(s.y - g.page.y);
          if (Math.hypot(x - points.at(-3)!, y - points.at(-2)!) < 0.35 / this.viewport().zoom) continue;
          points.push(x, y, this.pressureOf(step) ?? 0.5);
        }
        // Shift draws a straight line, handy for underlining and axes.
        if (e.shiftKey) points.splice(3, Math.max(0, points.length - 6));
        g.ink = { ...g.ink, points };
        useLive.setState({ ink: g.ink });
        return;
      }
      case 'erase':
        for (const step of e.getCoalescedEvents?.() ?? [e]) this.eraseAt(this.world(step));
        this.eraseAt(world);
        return;
      case 'shape': {
        let r = rectFrom(g.start, world);
        if (e.shiftKey) {
          const side = Math.max(r.w, r.h);
          r = { x: world.x < g.start.x ? g.start.x - side : g.start.x, y: world.y < g.start.y ? g.start.y - side : g.start.y, w: side, h: side };
        }
        g.item = { ...g.item, x: round(r.x - g.page.x), y: round(r.y - g.page.y), w: round(r.w), h: round(r.h) };
        w.setDrafts(new Map([[g.item.id, g.item]]));
        return;
      }
      case 'line': {
        const start = toWorld(w.layout, g.item.from)!;
        const to = this.lineEnd(e.shiftKey ? snapAngle(start, world) : world, g.item.id, e.pointerType);
        if (!to) return;
        g.item = { ...g.item, to };
        w.setDrafts(new Map([[g.item.id, g.item]]));
        return;
      }
      case 'move': {
        if (!g.moved && Math.hypot(world.x - g.start.x, world.y - g.start.y) * this.viewport().zoom < TAP_SLOP) return;
        g.moved = true;
        if (!g.items.length) {
          // Dragging from a highlight selects the words under it.
          this.gesture = null;
          this.startText(g.start, false, e);
          return;
        }
        let dx = world.x - g.start.x, dy = world.y - g.start.y;
        if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        this.preview(g.items.map((a) => translate(a, dx, dy)));
        useLive.setState({ cursor: 'grabbing' });
        return;
      }
      case 'resize': {
        const to = resizedRect(g.from, g.handle, world, e.shiftKey || g.items.some((a) => a.type === 'math') || (g.items.length > 1 || g.items[0]?.type === 'ink') && g.handle.length === 2, this.minimum(g.items));
        this.preview(g.items.map((a) => {
          if (a.type === 'line') return resize(a, this.local(g.from, a.from.page), this.local(to, a.from.page));
          return resize(a, this.local(g.from, a.page), this.local(to, a.page));
        }));
        return;
      }
      case 'end': {
        const fixed = toWorld(w.layout, g.side === 'from' ? g.item.to : g.item.from);
        const end = this.lineEnd(e.shiftKey && fixed ? snapAngle(fixed, world) : world, g.item.id, e.pointerType);
        if (end) { g.item = { ...g.item, [g.side]: end }; w.setDrafts(new Map([[g.item.id, g.item]])); }
        return;
      }
      case 'anchor': {
        const note = w.annotations.get(g.id);
        const box = note && worldBounds(note, w.layout);
        if (box) useLive.setState({ anchor: { from: { x: box.x + box.w / 2, y: box.y + 8 }, to: world } });
        return;
      }
      case 'marquee': {
        const r = rectFrom(g.start, world);
        useLive.setState({ marquee: r });
        const inside = [...w.annotations.values()].filter((a) => {
          const b = worldBounds(a, w.layout);
          return b && isMovable(a) && intersects({ ...b, w: Math.max(b.w, 0.1), h: Math.max(b.h, 0.1) }, r);
        });
        w.select([...g.keep, ...inside.map((a) => a.id)]);
        return;
      }
      case 'text': {
        if (!g.moved && Math.hypot(p.x - g.startedAt.x, p.y - g.startedAt.y) < 3) return;
        g.moved = true;
        const page = nearestPage(w.layout, world);
        const text = page && w.text?.pages[page.page];
        const index = text && hitText(text, { x: world.x - page.x, y: world.y - page.y }, false);
        if (page && typeof index === 'number') this.extendText(g, { page: page.page, index });
        return;
      }
      case 'region': {
        const r = rectFrom(g.start, world);
        useLive.setState({ region: r });
      }
    }
  }

  private extendText(g: Extract<Gesture, { kind: 'text' }>, to: TextPosition) {
    const w = useWorkspace.getState();
    if (!w.text) return;
    const range = orderRange(g.anchor, to);
    const dragged = range.from.page !== range.to.page || range.from.index !== range.to.index;
    // A mark covers whole words, so a drag needn't start exactly between letters.
    w.setTextRange(expandRange(w.text, range, g.mark && g.unit === 'text' && dragged ? 'word' : g.unit));
  }

  private local(r: Rect, page: number): Rect {
    const p = useWorkspace.getState().layout.byPage.get(page);
    return p ? { ...r, x: r.x - p.x, y: r.y - p.y } : r;
  }

  private minimum(items: Annotation[]) {
    return items.some((a) => a.type === 'note') ? { w: 90, h: 40 } : items.some((a) => a.type === 'text') ? { w: 40, h: 10 } : { w: 4, h: 4 };
  }

  /** Shows items as they would be after the drag, with tied line ends following. */
  private preview(next: Annotation[]) {
    const w = useWorkspace.getState();
    const changes = new Map<Id, Change>(next.map((a) => [a.id, { before: w.annotations.get(a.id) ?? null, after: a }]));
    const drafts = new Map<Id, Annotation | null>(next.map((a) => [a.id, a]));
    for (const [id, c] of followLinks(w.annotations, changes, w.layout)) drafts.set(id, c.after);
    w.setDrafts(drafts);
  }

  private eraseAt(world: Point) {
    const g = this.gesture;
    if (g?.kind !== 'erase') return;
    const w = useWorkspace.getState();
    const { mode, size } = useTools.getState().styles.eraser;
    const radius = size / 2 / this.viewport().zoom;
    useLive.setState({ eraser: { at: world, radius } });
    let changed = false;
    for (const a of [...visibleItems({ annotations: w.annotations, drafts: g.drafts })]) {
      if (a.type === 'note' || a.type === 'text' || a.type === 'math') continue;
      if (a.type === 'ink' && !a.marker && mode === 'partial') {
        const at = toPage(w.layout, world, a.page);
        const pieces = at && hits(a, w.layout, world, radius) ? eraseInk(a, at, radius) : null;
        if (!pieces) continue;
        if (w.annotations.has(a.id)) g.drafts.set(a.id, null); else g.drafts.delete(a.id);
        for (const points of pieces) {
          const piece: InkAnnotation = { ...a, id: newId(), points: points.map(round) };
          g.drafts.set(piece.id, piece);
        }
        changed = true;
      } else if (hits(a, w.layout, world, radius)) {
        if (w.annotations.has(a.id)) g.drafts.set(a.id, null); else g.drafts.delete(a.id);
        changed = true;
      }
    }
    if (changed) w.setDrafts(new Map(g.drafts));
  }

  // -------------------------------------------------------------------------------------
  // Pointer up

  up(e: PointerInput) {
    const known = this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (!g || !known) return;
    if (g.kind === 'pinch') {
      if (!g.ids.includes(e.pointerId)) return;
      this.end();
      return;
    }
    if (e.pointerType === 'touch' && [...this.pointers.values()].some((q) => q.type === 'pen')) return;
    const w = useWorkspace.getState();
    this.gesture = null;

    switch (g.kind) {
      case 'press': clearTimeout(g.timer); w.select([]); break;
      case 'pan':
        if (g.tap) {
          const hit = topHit(visibleItems(w), w.layout, g.tap, this.slop('touch'));
          w.select(hit ? [hit.id] : []);
        }
        break;
      case 'ink': w.commit([reanchor(g.ink, w.layout)]); break;
      case 'erase': w.commit([...g.drafts].map(([id, a]) => a ?? { remove: id })); break;
      case 'shape':
        if (g.item.w > 3 || g.item.h > 3) { w.commit([reanchor(g.item, w.layout)]); this.finishShape(g.item.id); } else w.setDrafts(null);
        break;
      case 'line': {
        const l = lineWorld(g.item, w.layout);
        if (l && Math.hypot(l.from.x - l.to.x, l.from.y - l.to.y) > 4) { w.commit([g.item]); this.finishShape(g.item.id); } else w.setDrafts(null);
        break;
      }
      case 'move':
        if (g.moved) {
          const moved = g.items.map((a) => w.drafts?.get(a.id) ?? a).map((a) => {
            // A line dragged by itself lets go of whatever it was tied to.
            if (a.type === 'line') {
              const { bind: f, ...from } = a.from, { bind: t, ...to } = a.to;
              const keep = (id: Id | undefined) => id !== undefined && w.selection.has(id);
              return reanchor({ ...a, from: keep(f) ? { ...from, bind: f! } : from, to: keep(t) ? { ...to, bind: t! } : to }, w.layout);
            }
            return reanchor(a, w.layout);
          });
          w.commit(moved);
        } else if (g.editOnTap && e.timeStamp - this.gestureStart < 400) w.edit(g.editOnTap);
        break;
      case 'resize': w.commit(g.items.map((a) => w.drafts?.get(a.id) ?? a)); break;
      case 'end': w.commit([g.item]); break;
      case 'anchor': this.dropAnchor(g.id, this.world(e)); break;
      case 'text': this.finishText(g); break;
      case 'region': {
        const live = useLive.getState().region;
        const page = live && (pageAt(w.layout, { x: live.x + live.w / 2, y: live.y + live.h / 2 }) ?? g.page);
        if (live && page && live.w > 8 && live.h > 8) {
          this.onRegion({ page: page.page, rect: { ...live, x: live.x - page.x, y: live.y - page.y } });
          useTools.getState().setTool('select');
        }
      }
    }
    this.end();
  }

  private finishShape(id: Id) { useWorkspace.getState().select([id]); }

  private finishText(g: Extract<Gesture, { kind: 'text' }>) {
    const w = useWorkspace.getState();
    if (!g.mark || !w.text || !w.textSelection) return;
    const { kind, color } = useTools.getState().styles.markup;
    const { range } = w.textSelection;
    const quads = rangeQuads(w.text, range);
    if (quads.length) w.commit([makeMarkup(quads, rangeText(w.text, range), kind, color)]);
    w.setTextRange(null);
  }

  private dropAnchor(id: Id, world: Point) {
    const w = useWorkspace.getState();
    const note = w.annotations.get(id);
    if (note?.type !== 'note' || !pageAt(w.layout, world)) return;
    const at = toPage(w.layout, world)!;
    const under = topHit([...w.annotations.values()].filter((a) => a.type === 'markup'), w.layout, world, 3);
    w.commit([{ ...note, anchor: { ...at, ...(under?.type === 'markup' ? { annotationId: under.id, quote: under.text.slice(0, 400) } : {}) } }]);
  }

  private end() {
    this.gesture = null;
    useLive.setState({ ink: null, marquee: null, region: null, eraser: null, anchor: null, busy: false, cursor: this.restingCursor() });
    if (useWorkspace.getState().drafts) useWorkspace.getState().setDrafts(null);
  }

  /** Drops the gesture in progress without keeping any of it. */
  abort() {
    if (this.gesture?.kind === 'press') clearTimeout(this.gesture.timer);
    if (this.gesture) this.end();
  }

  cancel(e: { pointerId: number }) {
    this.pointers.delete(e.pointerId);
    this.abort();
  }

  // -------------------------------------------------------------------------------------
  // Hover, wheel, keys

  private restingCursor(): string {
    const { tool } = useTools.getState();
    switch (tool) {
      case 'hand': return 'grab';
      case 'pen': case 'marker': case 'shape': case 'region': return 'crosshair';
      case 'eraser': return 'none';
      case 'markup': return 'text';
      case 'note': return 'copy';
      case 'text': case 'math': return 'text';
      default: return 'default';
    }
  }

  private hover(e: PointerInput) {
    const { tool } = useTools.getState();
    const world = this.world(e);
    if (tool === 'eraser' && e.pointerType !== 'touch') {
      useLive.setState({ eraser: { at: world, radius: useTools.getState().styles.eraser.size / 2 / this.viewport().zoom }, cursor: 'none' });
      return;
    }
    let cursor = this.spaceHeld ? 'grab' : this.restingCursor();
    if (tool === 'select' && !this.spaceHeld) {
      const w = useWorkspace.getState();
      const grip = this.gripAt(world, e.pointerType);
      if (grip) cursor = grip.length <= 2 ? `${grip}-resize` : grip === 'anchor' ? 'crosshair' : 'move';
      else {
        const hit = topHit(w.annotations.values(), w.layout, world, this.slop(e.pointerType));
        if (hit) cursor = hit.type === 'markup' ? 'pointer' : 'move';
        else if (this.textUnder(world)) cursor = 'text';
      }
    }
    const live = useLive.getState();
    if (live.cursor !== cursor || live.eraser) useLive.setState({ cursor, eraser: null });
  }

  leave() { if (!this.gesture && useLive.getState().eraser) useLive.setState({ eraser: null }); }

  /** Bounding box of the selected items in world space. */
  selectionRect(): Rect | null {
    return selectionRect();
  }

  private gripAt(world: Point, pointerType: string): Handle | 'from' | 'to' | 'anchor' | null {
    const w = useWorkspace.getState();
    const reach = (pointerType === 'touch' ? 18 : 8) / this.viewport().zoom;
    const near = (p: Point) => Math.hypot(p.x - world.x, p.y - world.y) <= reach;
    const items = [...w.selection].flatMap((id) => w.annotations.get(id) ?? []);
    const [first] = items;
    if (!first || items.every((a) => a.type === 'markup')) return null;
    if (items.length === 1 && first.type === 'line') {
      const l = lineWorld(first, w.layout);
      if (l && l.stub === undefined) { if (near(l.to)) return 'to'; if (near(l.from)) return 'from'; }
      return null;
    }
    const r = this.selectionRect();
    if (!r) return null;
    if (items.length === 1 && first.type === 'note' && near(anchorGrip(r, this.viewport().zoom))) return 'anchor';
    return handlesFor(items).find((h) => near(handlePoint(r, h))) ?? null;
  }

  wheel(e: { clientX: number; clientY: number; deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) {
    if (this.gesture && this.gesture.kind !== 'pan') return;
    const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? useView.getState().stage.h : 1;
    let dx = e.deltaX * unit, dy = e.deltaY * unit;
    const view = this.viewport();
    if (e.ctrlKey || e.metaKey) {
      useView.getState().set(zoomAt(view, this.at(e), view.zoom * Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.006)));
      return;
    }
    if (e.shiftKey && !dx) { dx = dy; dy = 0; }
    useView.getState().set({ ...view, x: view.x + dx / view.zoom, y: view.y + dy / view.zoom });
  }

  nudge(dx: number, dy: number) {
    const w = useWorkspace.getState();
    const items = [...w.selection].flatMap((id) => w.annotations.get(id) ?? []).filter(isMovable);
    if (!items.length) return false;
    w.commit(items.map((a) => translate(a, dx, dy)), `nudge:${items.map((a) => a.id).join()}`);
    return true;
  }
}

export function selectionRect(): Rect | null {
  const w = useWorkspace.getState();
  return union([...w.selection].flatMap((id) => {
    const a = w.drafts?.get(id) ?? w.annotations.get(id);
    const b = a && worldBounds(a, w.layout);
    return b ? [b] : [];
  }));
}

export const handlesFor = (items: Annotation[]): readonly Handle[] => {
  if (items.some((a) => a.type === 'markup')) return [];
  if (items.length > 1) return ['nw', 'ne', 'se', 'sw'];
  const a = items[0];
  if (a?.type === 'text') return ['w', 'e'];
  if (a?.type === 'math') return ['nw', 'ne', 'se', 'sw'];
  return a && (isBox(a) || a.type === 'ink') ? HANDLES : [];
};

export const anchorGrip = (r: Rect, zoom: number): Point => ({ x: r.x + r.w / 2, y: r.y - 20 / zoom });

function snapAngle(from: Point, to: Point): Point {
  const angle = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 12)) * (Math.PI / 12);
  const d = Math.hypot(to.x - from.x, to.y - from.y);
  return { x: from.x + d * Math.cos(angle), y: from.y + d * Math.sin(angle) };
}

export function resizedRect(from: Rect, handle: Handle, p: Point, keepRatio: boolean, min: { w: number; h: number }): Rect {
  let { x, y, w, h } = from;
  const right = x + w, bottom = y + h;
  if (handle.includes('e')) w = Math.max(min.w, p.x - x);
  if (handle.includes('w')) { w = Math.max(min.w, right - p.x); x = right - w; }
  if (handle.includes('s')) h = Math.max(min.h, p.y - y);
  if (handle.includes('n')) { h = Math.max(min.h, bottom - p.y); y = bottom - h; }
  if (keepRatio && handle.length === 2 && from.w && from.h) {
    const k = Math.max(w / from.w, h / from.h);
    w = from.w * k; h = from.h * k;
    if (handle.includes('w')) x = right - w;
    if (handle.includes('n')) y = bottom - h;
  }
  return { x, y, w, h };
}

export { takeZ, type PagePoint };
