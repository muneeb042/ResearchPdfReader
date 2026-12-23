import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/shallow';
import { visibleItems, useWorkspace } from '../store/workspace';
import { useView } from '../store/view';
import { useTools } from '../store/tools';
import { CanvasController } from './controller';
import { useLive } from './live';
import { visibleWorld, intersects } from './viewport';
import { paintInks, paintMarks } from './paint';
import { paintOverlay } from './overlay';
import { useTheme } from '../theme';
import { PageView } from './PageView';
import { ObjectLayer } from '../annotations/ObjectLayer';
import { SelectionPopover } from '../annotations/SelectionPopover';
import { useKeyboard } from '../ui/keyboard';
import { useFind } from '../pdf/find';

/** Matches a canvas to its CSS size and scales so one unit is one PDF point. */
function prepare(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const { stage, x, y, zoom } = useView.getState();
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const w = Math.round(stage.w * dpr), h = Math.round(stage.h * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.setTransform(zoom * dpr, 0, 0, zoom * dpr, -x * zoom * dpr, -y * zoom * dpr);
  return ctx;
}

export function Stage() {
  const stage = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const marks = useRef<HTMLCanvasElement>(null);
  const inks = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);

  const controller = useMemo(() => new CanvasController(
    () => stage.current?.getBoundingClientRect() ?? { left: 0, top: 0 },
  ), []);
  useKeyboard(controller);

  useLayoutEffect(() => {
    const el = stage.current!;
    const measure = () => {
      const w = el.clientWidth, h = el.clientHeight;
      const old = useView.getState().stage;
      if (w && h && (w !== old.w || h !== old.h)) useView.getState().setStage({ w, h });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => { observer.disconnect(); useView.getState().setStage({ w: 0, h: 0 }); };
  }, []);

  // Drawing runs outside React: any relevant change marks layers dirty, and one frame redraws them.
  useEffect(() => {
    let frame = 0;
    let base = true;
    const draw = () => {
      frame = 0;
      const v = useView.getState();
      const seen = visibleWorld(v, v.stage);
      const w = useWorkspace.getState();
      if (world.current) {
        world.current.style.transform = `translate(${-v.x * v.zoom}px, ${-v.y * v.zoom}px) scale(${v.zoom})`;
        world.current.style.setProperty('--zoom', String(v.zoom));
      }
      if (grid.current) {
        // Dots stay a comfortable distance apart at any zoom.
        let step = 24 * v.zoom;
        while (step < 16) step *= 2;
        while (step > 44) step /= 2;
        grid.current.style.backgroundSize = `${step}px ${step}px`;
        grid.current.style.backgroundPosition = `${-v.x * v.zoom}px ${-v.y * v.zoom}px`;
      }
      if (base) {
        base = false;
        const items = [...visibleItems(w)];
        const m = marks.current && prepare(marks.current);
        if (m) paintMarks(m, items, w.layout, seen);
        const i = inks.current && prepare(inks.current);
        if (i) paintInks(i, items, w.layout, seen);
      }
      const o = overlay.current && prepare(overlay.current);
      if (o && paintOverlay(o, seen)) schedule(false);
    };
    const schedule = (all: boolean) => {
      base ||= all;
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const stops = [
      useView.subscribe(() => schedule(true)),
      useWorkspace.subscribe((s, old) => {
        if (s.annotations !== old.annotations || s.drafts !== old.drafts || s.layout !== old.layout) schedule(true);
        else if (s.selection !== old.selection || s.textSelection !== old.textSelection || s.flash !== old.flash || s.editing !== old.editing) schedule(false);
      }),
      useLive.subscribe((s, old) => {
        if (s.cursor !== old.cursor && stage.current) stage.current.style.cursor = s.cursor;
        schedule(false);
      }),
      useFind.subscribe(() => schedule(false)),
      useTheme.subscribe(() => schedule(true)),
      useTools.subscribe((s, old) => {
        if (s.tool === old.tool) return;
        controller.abort();
        controller.setSpace(false);
        useLive.setState({ eraser: null });
        const w = useWorkspace.getState();
        if (s.tool !== 'select') { w.select([]); w.setTextRange(null); }
      }),
    ];
    schedule(true);
    // Labels drawn on the canvas need the interface font.
    void document.fonts?.ready.then(() => schedule(true));
    return () => { stops.forEach((stop) => stop()); cancelAnimationFrame(frame); };
  }, [controller]);

  // Wheel must be able to stop the browser's own page zoom, which React's passive listener can't.
  useEffect(() => {
    const el = stage.current!;
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest?.('[data-scroll]')) { if (!e.ctrlKey) return; }
      e.preventDefault();
      controller.wheel(e);
    };
    const noGesture = (e: Event) => e.preventDefault();
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('gesturestart', noGesture);
    return () => { el.removeEventListener('wheel', wheel); el.removeEventListener('gesturestart', noGesture); };
  }, [controller]);

  const pages = useVisiblePages();

  return (
    <div
      ref={stage}
      className="stage"
      data-testid="stage"
      role="application"
      aria-label="Paper canvas"
      tabIndex={-1}
      onPointerDown={(e) => {
        if ((e.target as Element).closest('[data-interactive]')) return;
        if (e.button === 1) e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur?.();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        controller.down(input(e));
        // Opening an editor on this press must not lose focus to the browser's default handling.
        if (useWorkspace.getState().editing) e.preventDefault();
      }}
      onMouseDown={(e) => { if (!(e.target as Element).closest('[data-interactive]')) e.preventDefault(); }}
      onPointerMove={(e) => {
        if (!controller.active && (e.target as Element).closest('[data-interactive]')) return;
        controller.move(input(e));
      }}
      onPointerUp={(e) => controller.up(input(e))}
      onPointerCancel={(e) => controller.cancel(e)}
      onPointerLeave={() => controller.leave()}
      onContextMenu={(e) => { if (!(e.target as Element).closest('[data-interactive]')) e.preventDefault(); }}
    >
      <div ref={grid} className="stage-grid" />
      <div ref={world} className="world">
        {pages.map((page) => <PageView key={page} page={page} />)}
      </div>
      <canvas ref={marks} className="layer layer-marks" />
      <ObjectLayer />
      <canvas ref={inks} className="layer" data-testid="ink-layer" />
      <canvas ref={overlay} className="layer" />
      <SelectionPopover />
    </div>
  );
}

const input = (e: React.PointerEvent) => {
  const native = e.nativeEvent;
  return Object.assign(native, { getCoalescedEvents: native.getCoalescedEvents?.bind(native) });
};

/** Indices of the pages near the viewport. Only these are mounted, however long the paper is. */
function useVisiblePages(): number[] {
  const layout = useWorkspace((s) => s.layout);
  return useView(useShallow((v) => {
    if (!v.stage.w) return [];
    const seen = visibleWorld(v, v.stage);
    const near = { x: seen.x, y: seen.y - seen.h * 0.75, w: seen.w, h: seen.h * 2.5 };
    return layout.placed.filter((p) => intersects(p, near)).map((p) => p.page).slice(0, 40);
  }));
}
