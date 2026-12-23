import type { PDFPageProxy, RenderTask } from './pdfjs';
import type { Rect } from '../model/types';
import { findPhotos } from './photos';

/** Larger bitmaps than this make phones and older laptops drop pages, so sharpness beyond it comes from a detail tile. */
export const MAX_PAGE_PIXELS = 9_000_000;

export interface RenderJob {
  page: number;
  /** Device pixels per PDF point. */
  scale: number;
  /** Part of the page to draw, in page space. Whole page when absent. */
  clip?: Rect;
  priority: number;
  /** Also find the photos on the page. */
  photos?: boolean;
}

interface Queued extends RenderJob {
  canvas: HTMLCanvasElement;
  resolve(photos: Rect[]): void;
  reject(error: unknown): void;
  cancelled: boolean;
  task?: RenderTask;
}

export class RenderCancelled extends Error {}

/** Draws pages a couple at a time, nearest first, and drops work that scrolled away. */
export class PageRenderer {
  private queue: Queued[] = [];
  private running = 0;
  constructor(private doc: { getPage(number: number): Promise<PDFPageProxy> }, private concurrency = 2) {}

  render(canvas: HTMLCanvasElement, job: RenderJob): { done: Promise<Rect[]>; cancel(): void } {
    let entry!: Queued;
    const done = new Promise<Rect[]>((resolve, reject) => {
      entry = { ...job, canvas, resolve, reject, cancelled: false };
    });
    this.queue.push(entry);
    this.pump();
    return {
      done,
      cancel: () => {
        if (entry.cancelled) return;
        entry.cancelled = true;
        entry.task?.cancel();
        const at = this.queue.indexOf(entry);
        if (at >= 0) { this.queue.splice(at, 1); entry.reject(new RenderCancelled()); }
      },
    };
  }

  private pump() {
    while (this.running < this.concurrency && this.queue.length) {
      this.queue.sort((a, b) => a.priority - b.priority);
      const next = this.queue.shift()!;
      this.running++;
      this.draw(next)
        .then(next.resolve, next.reject)
        .finally(() => { this.running--; this.pump(); });
    }
  }

  private async draw(job: Queued): Promise<Rect[]> {
    const page = await this.doc.getPage(job.page + 1);
    if (job.cancelled) throw new RenderCancelled();
    const full = page.getViewport({ scale: job.scale });
    const clip = job.clip;
    const viewport = clip
      ? page.getViewport({ scale: job.scale, offsetX: -clip.x * job.scale, offsetY: -clip.y * job.scale })
      : full;
    job.canvas.width = Math.max(1, Math.round(clip ? clip.w * job.scale : full.width));
    job.canvas.height = Math.max(1, Math.round(clip ? clip.h * job.scale : full.height));
    job.task = page.render({ canvas: job.canvas, viewport, recordImages: job.photos ?? false });
    try {
      await job.task.promise;
    } catch (error) {
      if (job.cancelled) throw new RenderCancelled();
      throw error;
    }
    return job.photos ? findPhotos(job.canvas, page.imageCoordinates as ArrayLike<number> | null, { w: full.width / job.scale, h: full.height / job.scale }) : [];
  }
}

export function pageScale(size: { w: number; h: number }, wanted: number): number {
  return Math.min(wanted, Math.sqrt(MAX_PAGE_PIXELS / (size.w * size.h)));
}
