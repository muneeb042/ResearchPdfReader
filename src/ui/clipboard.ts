import { useUi } from '../store/ui';

export async function copyText(text: string, done = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    useUi.getState().toast(done);
  } catch {
    useUi.getState().toast('This browser did not allow copying.', { tone: 'error' });
  }
}

export function download(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const safeName = (title: string) => title.replace(/[\\/:*?"<>|\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'paper';
