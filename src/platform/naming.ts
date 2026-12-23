/** Folder names people can read, with enough of the paper's id to find it again after a rename. */
export const folderLabel = (title: string, id: string) =>
  `${title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 70).replace(/[. ]+$/, '') || 'Paper'} (${tag(id)})`;
export const folderMatches = (name: string, id: string) => name.endsWith(`(${tag(id)})`);
const tag = (id: string) => id.replace(/[^a-z0-9]/gi, '').slice(0, 10);

/** The name of an added file in its paper's folder. */
export const addedLabel = (name: string, id: string, type: string) =>
  `${folderLabel(name.replace(/\.[a-z0-9]{1,5}$/i, '').slice(0, 40) || 'Added', id)}.${type === 'application/pdf' ? 'pdf' : type === 'image/jpeg' ? 'jpg' : 'png'}`;
/** Only plain file names, so nothing can be written outside the folder. */
export const isPlainName = (name: string) => /^[^\\/:*?"<>|\p{Cc}]+$/u.test(name) && !/^\.+$/.test(name);

export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return btoa(parts.join(''));
}
