import type { Point, Rect } from '../model/types';

/** World point (x, y) sits at the top-left of the stage; zoom is CSS pixels per PDF point. */
export interface Viewport { x: number; y: number; zoom: number }

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;
export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

export const screenToWorld = (v: Viewport, p: Point): Point => ({ x: v.x + p.x / v.zoom, y: v.y + p.y / v.zoom });
export const worldToScreen = (v: Viewport, p: Point): Point => ({ x: (p.x - v.x) * v.zoom, y: (p.y - v.y) * v.zoom });

/** Zooms while keeping the world point under `at` (screen pixels) still. */
export function zoomAt(v: Viewport, at: Point, zoom: number): Viewport {
  const z = clampZoom(zoom);
  const w = screenToWorld(v, at);
  return { x: w.x - at.x / z, y: w.y - at.y / z, zoom: z };
}

export const visibleWorld = (v: Viewport, stage: { w: number; h: number }): Rect => ({
  x: v.x, y: v.y, w: stage.w / v.zoom, h: stage.h / v.zoom,
});

export const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export type FitMode = 'page' | 'width';

/** Fits a rectangle in the stage. Width-fitting keeps margins on both sides for notes. */
export function fit(rect: Rect, stage: { w: number; h: number }, mode: FitMode): Viewport {
  const padX = Math.min(48, stage.w * 0.05);
  const padY = Math.min(36, stage.h * 0.05);
  const zoomW = (stage.w - padX * 2) / rect.w;
  const zoomH = (stage.h - padY * 2) / rect.h;
  const zoom = clampZoom(mode === 'page' ? Math.min(zoomW, zoomH) : zoomW);
  const x = rect.x + rect.w / 2 - stage.w / 2 / zoom;
  const y = mode === 'page' ? rect.y + rect.h / 2 - stage.h / 2 / zoom : rect.y - padY / zoom;
  return { x, y, zoom };
}
