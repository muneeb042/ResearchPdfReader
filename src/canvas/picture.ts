export interface Picture { data: ArrayBuffer; type: 'image/png' | 'image/jpeg'; w: number; h: number }

/** Longest side kept. Larger pictures slow tablets down and look no sharper on a page. */
const LONGEST = 4000;

/** A photo's own rotation tag, 1 when it is upright. */
export function jpegOrientation(data: ArrayBuffer): number {
  const v = new DataView(data);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return 1;
  for (let at = 2; at + 4 < v.byteLength;) {
    const marker = v.getUint16(at), size = v.getUint16(at + 2);
    if (marker === 0xffe1 && at + 18 < v.byteLength && v.getUint32(at + 4) === 0x45786966) {
      const tiff = at + 10;
      const little = v.getUint16(tiff) === 0x4949;
      const table = tiff + v.getUint32(tiff + 4, little);
      if (table + 2 > v.byteLength) return 1;
      for (let i = 0, n = v.getUint16(table, little); i < n; i++) {
        const entry = table + 2 + i * 12;
        if (entry + 10 > v.byteLength) return 1;
        if (v.getUint16(entry, little) === 0x0112) return v.getUint16(entry + 8, little);
      }
      return 1;
    }
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) return 1;
    at += 2 + size;
  }
  return 1;
}

/** Reads a picture in any format the browser knows. PNG and upright JPEG are kept as they are; the rest are redrawn. */
export async function readPicture(blob: Blob): Promise<Picture> {
  const image = new Image();
  const url = URL.createObjectURL(blob);
  try {
    image.src = url;
    await image.decode();
    let w = image.naturalWidth, h = image.naturalHeight;
    // A drawing without a size of its own still needs one.
    if (!w || !h) { w = 800; h = 600; }
    const data = await blob.arrayBuffer();
    const small = Math.max(w, h) <= LONGEST;
    if (small && (blob.type === 'image/png' || (blob.type === 'image/jpeg' && jpegOrientation(data) === 1))) return { data, type: blob.type, w, h };
    const scale = Math.min(1, LONGEST / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const type = blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
    if (!out) throw new Error('Too large to redraw.');
    return { data: await out.arrayBuffer(), type, w: canvas.width, h: canvas.height };
  } finally { URL.revokeObjectURL(url); }
}
