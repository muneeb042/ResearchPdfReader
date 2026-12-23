import { Clipboard } from '@capacitor/clipboard';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { bytesToBase64, folderLabel, folderMatches } from './naming';
import type { Shell } from './shell';

const directory = Directory.Documents;

const toDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** Papers go to the app's own folder, which the Files app shows under "On My iPad". */
export function ipadShell(): Shell {
  const folders = async () => (await Filesystem.readdir({ path: '', directory })).files.filter((f) => f.type === 'directory').map((f) => f.name);
  const find = async (id: string) => (await folders()).find((name) => folderMatches(name, id));
  const writeText = (path: string, data: string) => Filesystem.writeFile({ path, data, directory, encoding: Encoding.UTF8 });
  const addedNames = async (name: string) => (await Filesystem.readdir({ path: `${name}/added`, directory }).catch(() => ({ files: [] }))).files.map((f) => f.name);
  const toBytes = ({ data }: { data: string | Blob }) => Uint8Array.from(atob(data as string), (c) => c.charCodeAt(0)).buffer;
  return {
    kind: 'ipad',
    folderName: 'Marginalia, under On My iPad in the Files app',
    async list() {
      const ids: string[] = [];
      for (const name of await folders()) {
        try {
          const { data } = await Filesystem.readFile({ path: `${name}/id.txt`, directory, encoding: Encoding.UTF8 });
          ids.push(String(data).trim());
        } catch { /* Not one of ours, or not finished. */ }
      }
      return ids;
    },
    async write(id, title, { record, notes, pdf, added }) {
      let name = await find(id);
      if (!name) { name = folderLabel(title, id); await Filesystem.mkdir({ path: name, directory, recursive: true }); }
      if (pdf) await Filesystem.writeFile({ path: `${name}/paper.pdf`, data: bytesToBase64(new Uint8Array(pdf)), directory });
      if (added?.files.length) await Filesystem.mkdir({ path: `${name}/added`, directory, recursive: true }).catch(() => {});
      for (const f of added?.files ?? []) await Filesystem.writeFile({ path: `${name}/added/${f.name}`, data: bytesToBase64(new Uint8Array(f.data)), directory });
      await writeText(`${name}/notes.md`, notes);
      // Written aside first, so a crash never leaves half a record.
      await writeText(`${name}/marginalia.new`, record);
      await Filesystem.deleteFile({ path: `${name}/marginalia.json`, directory }).catch(() => {});
      await Filesystem.rename({ from: `${name}/marginalia.new`, to: `${name}/marginalia.json`, directory, toDirectory: directory });
      await writeText(`${name}/id.txt`, id);
      // Only once the record no longer names them.
      if (added) for (const f of await addedNames(name)) if (!added.keep.includes(f)) await Filesystem.deleteFile({ path: `${name}/added/${f}`, directory }).catch(() => {});
    },
    async read(id) {
      const name = await find(id);
      if (!name) return null;
      const text = (file: string) => Filesystem.readFile({ path: `${name}/${file}`, directory, encoding: Encoding.UTF8 });
      const [record, pdf] = await Promise.all([
        text('marginalia.json').catch(() => text('marginalia.new')),
        Filesystem.readFile({ path: `${name}/paper.pdf`, directory }),
      ]);
      const added = await Promise.all((await addedNames(name)).map(async (file) => ({ name: file, data: toBytes(await Filesystem.readFile({ path: `${name}/added/${file}`, directory })) })));
      return { record: record.data as string, pdf: toBytes(pdf), added };
    },
    async remove(id) {
      const name = await find(id);
      if (name) await Filesystem.rmdir({ path: name, directory, recursive: true });
    },
    copyText: (text) => Clipboard.write({ string: text }),
    async saveFile(data, name) {
      const { uri } = await Filesystem.writeFile({ path: name, data: (await toDataUrl(data)).split(',')[1]!, directory: Directory.Cache });
      // Closing the share sheet without choosing is not a failure.
      await Share.share({ files: [uri] }).catch((e: Error) => { if (!/cancel/i.test(e.message)) throw e; });
    },
  };
}
