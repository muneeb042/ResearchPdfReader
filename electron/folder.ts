import { access, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { folderLabel, folderMatches } from '../src/platform/naming.js';

/** The library as ordinary files: one folder for each paper, with its PDF, its notes and a full record. */
export class LibraryFolder {
  constructor(readonly root: string, private trash: (path: string) => Promise<void>) {}

  private async folders() {
    try { return (await readdir(this.root, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; }
  }
  async find(id: string) {
    const name = (await this.folders()).find((n) => folderMatches(n, id));
    return name ? join(this.root, name) : null;
  }
  async list(): Promise<string[]> {
    const found = await Promise.all((await this.folders()).map(async (name) => {
      try {
        const record = JSON.parse(await readFile(join(this.root, name, 'marginalia.json'), 'utf8')) as { paper?: { id?: unknown } };
        await access(join(this.root, name, 'paper.pdf'));
        return typeof record.paper?.id === 'string' ? record.paper.id : null;
      } catch { return null; }
    }));
    return found.filter((id) => id !== null);
  }
  async write(id: string, title: string, files: { record: string; notes: string; pdf?: ArrayBuffer }) {
    const dir = (await this.find(id)) ?? join(this.root, folderLabel(title, id));
    await mkdir(dir, { recursive: true });
    if (files.pdf) await replace(join(dir, 'paper.pdf'), new Uint8Array(files.pdf));
    await replace(join(dir, 'notes.md'), files.notes);
    await replace(join(dir, 'marginalia.json'), files.record);
  }
  async read(id: string) {
    const dir = await this.find(id);
    if (!dir) return null;
    const [record, pdf] = await Promise.all([readFile(join(dir, 'marginalia.json'), 'utf8'), readFile(join(dir, 'paper.pdf'))]);
    return { record, pdf: pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer };
  }
  async remove(id: string) {
    const dir = await this.find(id);
    if (dir) await this.trash(dir);
  }
}

/** Written aside first, so a crash or a full disk never leaves half a file. */
export async function replace(path: string, data: string | Uint8Array) {
  await writeFile(`${path}.new`, data);
  await rename(`${path}.new`, path);
}
