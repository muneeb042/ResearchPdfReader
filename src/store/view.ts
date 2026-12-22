import { create } from 'zustand';
import type { Viewport } from '../canvas/viewport';

interface ViewState extends Viewport {
  stage: { w: number; h: number };
  set(v: Viewport): void;
  setStage(stage: { w: number; h: number }): void;
  animateTo(v: Viewport, ms?: number): void;
}

let frame = 0;
let finish: ReturnType<typeof setTimeout> | undefined;
const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;

/** Kept apart from the workspace store because it changes on every scroll frame. */
export const useView = create<ViewState>((set, get) => ({
  x: 0, y: 0, zoom: 1,
  stage: { w: 0, h: 0 },
  set: ({ x, y, zoom }) => { globalThis.cancelAnimationFrame?.(frame); clearTimeout(finish); set({ x, y, zoom }); },
  setStage: (stage) => set({ stage }),
  animateTo(to, ms = 200) {
    const from = get();
    if (reducedMotion() || typeof requestAnimationFrame === 'undefined') { from.set(to); return; }
    cancelAnimationFrame(frame);
    clearTimeout(finish);
    // Timed from the first frame, since a frame's clock can lag behind performance.now().
    let start: number | null = null;
    // Lands on the target even when the browser holds back frames.
    finish = setTimeout(() => get().set(to), ms + 250);
    const step = (now: number) => {
      start ??= now;
      const t = Math.min(1, (now - start) / ms);
      const k = 1 - (1 - t) ** 3;
      const zoom = from.zoom * (to.zoom / from.zoom) ** k;
      set({ x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, zoom });
      if (t < 1) frame = requestAnimationFrame(step); else clearTimeout(finish);
      else set({ x: to.x, y: to.y, zoom: to.zoom });
    };
    frame = requestAnimationFrame(step);
  },
}));
