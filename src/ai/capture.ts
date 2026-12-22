import type { RegionCapture } from '../canvas/controller';
import { newId } from '../model/types';
import { paintInks, paintMarks } from '../canvas/paint';
import { computeLayout } from '../canvas/layout';
import { textInRect } from '../pdf/text';
import { useWorkspace } from '../store/workspace';
import { useAssistant } from '../store/assistant';
import { useUi } from '../store/ui';

/** Longest side of a captured image. Enough for small print in a figure. */
const MAX_SIDE = 1400;

/** Turns a rectangle on the canvas into an image, with any handwriting in it, for the assistant. */
export async function captureRegion({ page, rect }: RegionCapture) {
  const { session, text, annotations } = useWorkspace.getState();
  if (!session) return;
  const scale = Math.min(3, MAX_SIDE / Math.max(rect.w, rect.h));
  try {
    const canvas = document.createElement('canvas');
    await session.renderer.render(canvas, { page, scale, clip: rect, priority: -1 }).done;
    const ctx = canvas.getContext('2d')!;
    const single = computeLayout(session.paper.pages, 'single', page);
    const origin = single.byPage.get(page)!;
    const seen = { x: origin.x + rect.x, y: origin.y + rect.y, w: rect.w, h: rect.h };
    ctx.setTransform(scale, 0, 0, scale, -seen.x * scale, -seen.y * scale);
    ctx.globalCompositeOperation = 'multiply';
    paintMarks(ctx, annotations.values(), single, seen);
    ctx.globalCompositeOperation = 'source-over';
    paintInks(ctx, annotations.values(), single, seen);
    let image = canvas.toDataURL('image/png');
    // Photographs make huge PNGs; line art and text stay lossless.
    if (image.length > 900_000) image = canvas.toDataURL('image/jpeg', 0.88);
    const pageText = text?.pages[page];
    useAssistant.getState().addContext({
      id: newId(), kind: 'region', page, image,
      text: pageText ? textInRect(pageText, rect) : '', quads: [{ page, ...rect }],
    });
    useUi.getState().openSide('assistant');
  } catch (error) {
    console.error(error);
    useUi.getState().toast('That region could not be captured. Try again.', { tone: 'error' });
  }
}
