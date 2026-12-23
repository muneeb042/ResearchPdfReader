import type { Rect } from '../model/types';

type Source = HTMLCanvasElement | HTMLImageElement;

/** True for diagrams, screenshots and scans on white, which read well with their lightness turned round. Photos don't. */
export function mostlyWhite(source: Source, area: Rect): boolean {
  const n = 24;
  const canvas = document.createElement('canvas');
  canvas.width = n; canvas.height = n;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, n, n);
  ctx.drawImage(source, area.x, area.y, area.w, area.h, 0, 0, n, n);
  const { data } = ctx.getImageData(0, 0, n, n);
  let light = 0;
  for (let i = 0; i < data.length; i += 4) if (Math.min(data[i]!, data[i + 1]!, data[i + 2]!) > 205) light++;
  return light > n * n * 0.45;
}

/** Where the photos on a drawn page are, as fractions of it. `corners` holds three corners of each picture, as PDF.js records them. */
export function findPhotos(canvas: HTMLCanvasElement, corners: ArrayLike<number> | null, size: { w: number; h: number }): Rect[] {
  const out: Rect[] = [];
  for (let i = 0; corners && i + 5 < corners.length; i += 6) {
    const xs = [corners[i]!, corners[i + 2]!, corners[i + 4]!].map((v) => Math.min(1, Math.max(0, v)));
    const ys = [corners[i + 1]!, corners[i + 3]!, corners[i + 5]!].map((v) => Math.min(1, Math.max(0, v)));
    const x = Math.min(...xs), y = Math.min(...ys);
    const r = { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    // Smaller pictures are mostly symbols and logos.
    if (r.w * size.w < 24 || r.h * size.h < 24) continue;
    if (!mostlyWhite(canvas, { x: r.x * canvas.width, y: r.y * canvas.height, w: r.w * canvas.width, h: r.h * canvas.height })) out.push(r);
  }
  return out;
}

/** The drawn page, with its photos copied on top so a filter on the page doesn't reach them. `clip` is the part drawn, as fractions. */
export function withPhotos(canvas: HTMLCanvasElement, photos: Rect[], clip: Rect = { x: 0, y: 0, w: 1, h: 1 }): HTMLElement {
  const box = document.createElement('div');
  canvas.className = 'page-drawing';
  box.append(canvas);
  for (const p of photos) {
    const x0 = Math.max(0, (p.x - clip.x) / clip.w), y0 = Math.max(0, (p.y - clip.y) / clip.h);
    const x1 = Math.min(1, (p.x + p.w - clip.x) / clip.w), y1 = Math.min(1, (p.y + p.h - clip.y) / clip.h);
    const px = { x: Math.round(x0 * canvas.width), y: Math.round(y0 * canvas.height), w: Math.round((x1 - x0) * canvas.width), h: Math.round((y1 - y0) * canvas.height) };
    if (px.w < 1 || px.h < 1) continue;
    const copy = document.createElement('canvas');
    copy.width = px.w; copy.height = px.h;
    copy.getContext('2d')!.drawImage(canvas, px.x, px.y, px.w, px.h, 0, 0, px.w, px.h);
    copy.className = 'page-photo';
    Object.assign(copy.style, { left: `${(px.x / canvas.width) * 100}%`, top: `${(px.y / canvas.height) * 100}%`, width: `${(px.w / canvas.width) * 100}%`, height: `${(px.h / canvas.height) * 100}%` });
    box.append(copy);
  }
  return box;
}
