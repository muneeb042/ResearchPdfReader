import { memo, useEffect, useRef, useState } from 'react';
import { documents, useWorkspace } from '../store/workspace';
import { capital, documentAt, pageName } from '../store/documents';
import { useView } from '../store/view';
import { useTools } from '../store/tools';
import { X } from 'lucide-react';
import { useTheme } from '../theme';
import { withPhotos } from '../pdf/photos';
import { pageScale, RenderCancelled } from '../pdf/renderer';
import { intersects, visibleWorld } from './viewport';
import type { Rect } from '../model/types';

const dpr = () => Math.min(window.devicePixelRatio || 1, 2.5);

/**
 * One PDF page. While zooming, the existing bitmap is stretched; once things settle the page
 * is drawn again at the new size and swapped in whole, so it never flashes white.
 */
export const PageView = memo(function PageView({ page }: { page: number }) {
  const placed = useWorkspace((s) => s.layout.byPage.get(page));
  const renderer = useWorkspace((s) => s.session?.renderer);
  const dark = useTheme((s) => s.dark);
  const holder = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  // Out of the way while writing, so a pen never lands on it.
  const removable = useTools((s) => s.tool === 'select' || s.tool === 'hand');
  const others = useWorkspace((s) => s.layout.order.length > 1);
  const all = useWorkspace(documents);
  const name = pageName(all, page);
  const number = page - (documentAt(all, page)?.start ?? 0) + 1;
  const width = placed?.w, height = placed?.h;

  useEffect(() => {
    if (!renderer || !width || !height) return;
    const size = { w: width, h: height };
    let job: { cancel(): void } | null = null;
    let detailJob: { cancel(): void } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let drawnScale = 0;
    let detailKey = '';
    let gone = false;
    let photos: Rect[] = [];
    let base: Promise<unknown> = Promise.resolve();

    const place = (canvas: HTMLElement, kind: 'base' | 'detail', clip?: Rect) => {
      const host = holder.current;
      if (!host) return;
      canvas.className = `page-bitmap page-${kind}`;
      if (clip) Object.assign(canvas.style, { left: `${clip.x}px`, top: `${clip.y}px`, width: `${clip.w}px`, height: `${clip.h}px` });
      const old = host.querySelector(`.page-${kind}`);
      if (old) old.replaceWith(canvas);
      else if (kind === 'base') host.prepend(canvas);
      else host.append(canvas);
    };

    const refresh = () => {
      const v = useView.getState();
      const spot = useWorkspace.getState().layout.byPage.get(page);
      if (!spot || !v.stage.w || gone) return;
      const seen = visibleWorld(v, v.stage);
      const distance = Math.abs(spot.y + spot.h / 2 - seen.y - seen.h / 2);
      const wanted = v.zoom * dpr();
      const scale = pageScale(size, wanted);

      if (Math.abs(scale - drawnScale) / scale > 0.02) {
        job?.cancel();
        const canvas = document.createElement('canvas');
        const current = renderer.render(canvas, { page, scale, priority: distance, photos: dark });
        job = current;
        base = current.done.catch(() => {});
        current.done.then((found) => {
          if (gone) return;
          drawnScale = scale;
          photos = found;
          place(withPhotos(canvas, photos), 'base');
          setState('ready');
        }, (error) => {
          if (gone || error instanceof RenderCancelled) return;
          console.error(error);
          setState((s) => (s === 'ready' ? s : 'failed'));
        });
      }

      // Zoomed in past the bitmap limit: draw the visible part sharply on top.
      detailJob?.cancel();
      const detail = holder.current?.querySelector('.page-detail');
      if (wanted > scale * 1.05 && intersects(spot, seen)) {
        const x0 = Math.max(0, seen.x - spot.x), y0 = Math.max(0, seen.y - spot.y);
        const clip = { x: x0, y: y0, w: Math.min(size.w, seen.x + seen.w - spot.x) - x0, h: Math.min(size.h, seen.y + seen.h - spot.y) - y0 };
        const key = [clip.x, clip.y, clip.w, wanted].map((n) => n.toFixed(2)).join();
        if (key === detailKey && detail) return;
        const canvas = document.createElement('canvas');
        const current = renderer.render(canvas, { page, scale: wanted, clip, priority: distance + 1 });
        detailJob = current;
        Promise.all([current.done, base]).then(() => {
          if (gone || detailJob !== current) return;
          detailKey = key;
          place(withPhotos(canvas, photos, { x: clip.x / size.w, y: clip.y / size.h, w: clip.w / size.w, h: clip.h / size.h }), 'detail', clip);
        }, () => {});
      } else if (detail) { detail.remove(); detailKey = ''; }
    };

    refresh();
    const stop = useView.subscribe(() => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 140);
    });
    return () => { gone = true; stop(); clearTimeout(timer); job?.cancel(); detailJob?.cancel(); };
  }, [renderer, page, width, height, attempt, dark]);

  if (!placed) return null;
  return (
    <div className="page" style={{ left: placed.x, top: placed.y, width: placed.w, height: placed.h }} data-page={page + 1}>
      <div ref={holder} className="page-holder" />
      {removable && others && (
        <button data-interactive className="page-remove" title={`Remove ${name} from the canvas`} aria-label={`Remove ${name} from the canvas`} onClick={() => useWorkspace.getState().removePages([page])}><X /></button>
      )}
      {state === 'loading' && <span className="page-wait">{number}</span>}
      {state === 'failed' && (
        <button data-interactive className="page-retry" onClick={() => { setState('loading'); setAttempt((n) => n + 1); }}>
          {capital(name)} could not be drawn. Try again
        </button>
      )}
    </div>
  );
});
