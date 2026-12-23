import { shown, useTheme } from '../theme';
import type { Rect } from '../model/types';
import { useWorkspace } from '../store/workspace';
import { useView } from '../store/view';
import { useFind } from '../pdf/find';
import { lineWorld, worldBounds } from '../annotations/geometry';
import { anchorGrip, handlesFor, selectionRect } from './controller';
import { useLive } from './live';
import { eachQuad, handlePoint, paintInk } from './paint';

const FLASH_MS = 1400;

/** Draws selection, live strokes and other feedback. Returns true while something is animating. */
export function paintOverlay(ctx: CanvasRenderingContext2D, seen: Rect): boolean {
  const w = useWorkspace.getState();
  const live = useLive.getState();
  const { zoom } = useView.getState();
  const px = 1 / zoom;
  let animating = false;
  const { dark } = useTheme.getState();
  const tone = dark ? '110,170,235' : '29,95,168';
  const ACCENT = shown('#1d5fa8');

  const { hits, current } = useFind.getState();
  hits.forEach((quads, i) => {
    ctx.fillStyle = i === current ? `rgba(240,140,30,${dark ? 0.6 : 0.45})` : `rgba(250,205,70,${dark ? 0.3 : 0.35})`;
    eachQuad(quads, w.layout, seen, (q) => ctx.fillRect(q.x, q.y, q.w, q.h));
  });

  if (w.flash) {
    const age = Date.now() - w.flash.at;
    if (age < FLASH_MS) {
      ctx.fillStyle = `rgba(${tone},${0.28 * (1 - age / FLASH_MS)})`;
      eachQuad(w.flash.quads, w.layout, seen, (q) => ctx.fillRect(q.x - 1, q.y, q.w + 2, q.h));
      animating = true;
    }
  }

  if (w.textSelection) {
    ctx.fillStyle = `rgba(${tone},.26)`;
    eachQuad(w.textSelection.quads, w.layout, seen, (q) => ctx.fillRect(q.x, q.y, q.w, q.h));
  }

  if (live.ink) {
    if (live.ink.marker && !dark) ctx.globalCompositeOperation = 'multiply';
    paintInk(ctx, live.ink, w.layout, false);
    ctx.globalCompositeOperation = 'source-over';
  }

  const items = [...w.selection].flatMap((id) => w.drafts?.get(id) ?? w.annotations.get(id) ?? []);
  if (items.length) {
    ctx.strokeStyle = ACCENT; ctx.fillStyle = '#fff'; ctx.lineWidth = px * 1.25;
    const dot = (x: number, y: number, r = 4.5) => { ctx.beginPath(); ctx.arc(x, y, r * px, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); };
    const [first] = items;
    if (items.length === 1 && first!.type === 'line') {
      const l = lineWorld(first!, w.layout);
      if (l && l.stub === undefined) { dot(l.from.x, l.from.y); dot(l.to.x, l.to.y); }
    } else if (first!.type === 'markup' && items.length === 1) {
      eachQuad(first!.quads, w.layout, seen, (q) => ctx.strokeRect(q.x - 1, q.y - 0.5, q.w + 2, q.h + 1));
    } else {
      if (items.length > 1) {
        ctx.globalAlpha = 0.45;
        for (const a of items) { const b = worldBounds(a, w.layout); if (b) ctx.strokeRect(b.x, b.y, b.w, b.h); }
        ctx.globalAlpha = 1;
      }
      const r = selectionRect();
      if (r) {
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        if (w.editing === null && !live.busy) {
          for (const h of handlesFor(items)) {
            const p = handlePoint(r, h);
            const s = 3.5 * px;
            ctx.beginPath(); ctx.rect(p.x - s, p.y - s, s * 2, s * 2); ctx.fill(); ctx.stroke();
          }
          if (items.length === 1 && first!.type === 'note') {
            const g = anchorGrip(r, zoom);
            ctx.beginPath(); ctx.moveTo(g.x, r.y); ctx.lineTo(g.x, g.y); ctx.stroke();
            ctx.fillStyle = ACCENT;
            dot(g.x, g.y, 5);
          }
        }
      }
    }
  }

  if (live.marquee) {
    ctx.fillStyle = `rgba(${tone},.09)`; ctx.strokeStyle = ACCENT; ctx.lineWidth = px;
    ctx.fillRect(live.marquee.x, live.marquee.y, live.marquee.w, live.marquee.h);
    ctx.strokeRect(live.marquee.x, live.marquee.y, live.marquee.w, live.marquee.h);
  }
  if (live.eraser) {
    ctx.strokeStyle = dark ? 'rgba(220,226,232,.8)' : 'rgba(30,36,44,.75)'; ctx.fillStyle = dark ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.55)'; ctx.lineWidth = px;
    ctx.beginPath(); ctx.arc(live.eraser.at.x, live.eraser.at.y, live.eraser.radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  if (live.anchor) {
    ctx.strokeStyle = ACCENT; ctx.fillStyle = ACCENT; ctx.lineWidth = px * 1.5; ctx.setLineDash([5 * px, 4 * px]);
    ctx.beginPath(); ctx.moveTo(live.anchor.from.x, live.anchor.from.y); ctx.lineTo(live.anchor.to.x, live.anchor.to.y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(live.anchor.to.x, live.anchor.to.y, 4 * px, 0, Math.PI * 2); ctx.fill();
  }
  return animating;
}
