import { useUi } from '../store/ui';
import { shell } from '../platform/shell';

export async function copyText(text: string, done = 'Copied'): Promise<boolean> {
  try {
    await (shell()?.copyText?.(text) ?? navigator.clipboard.writeText(text));
    if (done) useUi.getState().toast(done);
    return true;
  } catch {
    useUi.getState().toast('This browser did not allow copying.', { tone: 'error' });
    return false;
  }
}

/** Null when the browser doesn't let a page read the clipboard. */
export async function readClipboard(): Promise<string | null> {
  try { return await (shell()?.readText?.() ?? navigator.clipboard.readText()); } catch { return null; }
}

export async function copyPicture(dataUrl: string) {
  try {
    const s = shell();
    if (s?.copyImage) await s.copyImage(dataUrl);
    else await navigator.clipboard.write([new ClipboardItem({ 'image/png': asPng(dataUrl) })]);
    useUi.getState().toast('Picture copied');
  } catch {
    useUi.getState().toast('This browser did not allow copying the picture.', { tone: 'error' });
  }
}

/** Browsers only take PNG on the clipboard. */
async function asPng(dataUrl: string): Promise<Blob> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext('2d')!.drawImage(image, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No picture'))), 'image/png'));
}

/** Hands a file to the reader: a download, or the share sheet in the iPad app. */
export async function download(data: Blob, name: string) {
  const s = shell();
  if (s?.saveFile) return s.saveFile(data, name);
  const url = URL.createObjectURL(data);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const safeName = (title: string) => title.replace(/[\\/:*?"<>|\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'paper';
