import type { Id, Paper } from '../model/types';
import { newId } from '../model/types';
import { papers } from '../db/repository';
import { openPdf } from '../pdf/pdfjs';
import { extractPaperText, pageProse } from '../pdf/text';
import { guessMetadata } from '../pdf/metadata';
import { PageRenderer } from '../pdf/renderer';

export class DuplicatePaper extends Error {
  constructor(public paper: Paper) { super('Already imported'); }
}

async function sha256(data: ArrayBuffer): Promise<string> {
  // crypto.subtle needs a secure context; without it fall back to size plus a simple checksum.
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  let hash = 0x811c9dc5;
  for (const byte of new Uint8Array(data)) hash = Math.imul(hash ^ byte, 0x01000193);
  return `${data.byteLength}-${(hash >>> 0).toString(16)}`;
}

async function makeThumbnail(doc: Parameters<typeof extractPaperText>[0], width: number): Promise<string> {
  if (typeof document === 'undefined') return '';
  try {
    const canvas = document.createElement('canvas');
    await new PageRenderer(doc).render(canvas, { page: 0, scale: 180 / width, priority: 0 }).done;
    return canvas.toDataURL('image/webp', 0.8);
  } catch {
    return '';
  }
}

export async function importPdf(
  file: File,
  place: { folderId: Id | null; collectionIds: Id[] },
  onState: (state: string) => void = () => {},
): Promise<Paper> {
  const data = await file.arrayBuffer();
  const fileHash = await sha256(data);
  const existing = await papers.byHash(fileHash);
  if (existing) throw new DuplicatePaper(existing);

  const doc = await openPdf(data);
  try {
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const { width, height } = (await doc.getPage(i)).getViewport({ scale: 1 });
      pages.push({ w: width, h: height });
    }
    const text = await extractPaperText(doc, undefined, (p) => onState(`Reading page ${p.page + 1} of ${doc.numPages}`));
    const meta = await guessMetadata(doc, text, file.name);
    onState('Saving');
    const paper: Paper = {
      ...meta,
      id: newId(),
      fileName: file.name,
      fileSize: data.byteLength,
      fileHash,
      pages,
      ...place,
      addedAt: Date.now(),
      openedAt: null,
      status: 'unread',
      currentPage: 0,
      readPages: [],
      thumbnail: await makeThumbnail(doc, pages[0]!.w),
      deletedAt: null,
      activeWorkspaceId: null,
    };
    const workspace = await papers.add(paper, data, text.pages.map(pageProse));
    return { ...paper, activeWorkspaceId: workspace.id };
  } finally {
    void doc.loadingTask.destroy();
  }
}
