import { create } from 'zustand';
import type { InkAnnotation, Point, Rect } from '../model/types';
import type { Handle } from './paint';

/** Short-lived drawing feedback. Only the overlay canvas listens to it. */
export interface Live {
  ink: InkAnnotation | null;
  marquee: Rect | null;
  /** Region being captured for the assistant, in world space. */
  region: Rect | null;
  eraser: { at: Point; radius: number } | null;
  anchor: { from: Point; to: Point } | null;
  cursor: string;
  busy: boolean;
}

export const useLive = create<Live>(() => ({ ink: null, marquee: null, region: null, eraser: null, anchor: null, cursor: 'default', busy: false }));
export type { Handle };
