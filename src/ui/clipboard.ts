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
