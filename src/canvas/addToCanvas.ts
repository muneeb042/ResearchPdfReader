import type { Annotation, Id, ImageAnnotation, Paper, Point, Size } from '../model/types';
import { newId } from '../model/types';
import { assets, files as paperFiles } from '../db/repository';
import { describeStorageError, requestDurableStorage } from '../db/database';
import { openPdf } from '../pdf/pdfjs';
import { extractPaperText } from '../pdf/text';
import { guessMetadata } from '../pdf/metadata';
import { useLibrary, type ImportJob } from '../store/library';
import { useTools } from '../store/tools';
import { useUi } from '../store/ui';
import { useView } from '../store/view';
import { useWorkspace, takeZ } from '../store/workspace';
import { makeNote, NOTE_WIDTH } from '../annotations/create';
import { reanchor } from '../annotations/geometry';
import { toPage } from './layout';
import { screenToWorld } from './viewport';
import { readPicture, type Picture } from './picture';

/** Largest size a new picture takes on the canvas, in PDF points. */
const PICTURE = { w: 360, h: 420 };

const isPdf = (f: Blob) => f.type === 'application/pdf' || (f instanceof File && /\.pdf$/i.test(f.name));
const isPicture = (f: Blob) => f.type.startsWith('image/') || (f instanceof File && /\.(png|jpe?g|webp|gif|bmp|svg|heic|avif)$/i.test(f.name));

const middle = (): Point => { const v = useView.getState(); return screenToWorld(v, { x: v.stage.w / 2, y: v.stage.h * 0.42 }); };
const inWorkspace = (id: Id) => useWorkspace.getState().session?.workspace.id === id;

async function working<T>(name: string, work: () => Promise<T>): Promise<T> {
  const job: ImportJob = { name, state: 'Adding' };
  useLibrary.setState((s) => ({ importing: [...s.importing, job] }));
  try { return await work(); } finally { useLibrary.setState((s) => ({ importing: s.importing.filter((j) => j !== job) })); }
}

const complain = (name: string, error: unknown) => {
  console.error(error);
  const known = error instanceof Error && (error.name === 'PdfOpenError' || error.name === 'PictureError');
  useUi.getState().toast(`${name}: ${known ? error.message : describeStorageError(error)}`, { tone: 'error' });
};

/** Puts a PDF on the open canvas, next to what is there or at a point. It gets its own copy of the file. */
export async function addPdf(data: ArrayBuffer, name: string, options: { title?: string; at?: Point } = {}) {
  const { session } = useWorkspace.getState();
  if (!session) return;
  await working(name, async () => {
    const doc = await openPdf(data);
    try {
      const pages: Size[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const { width, height } = (await doc.getPage(i)).getViewport({ scale: 1 });
        pages.push({ w: width, h: height });
      }
      const title = options.title ?? (await guessMetadata(doc, await extractPaperText(doc, undefined, undefined, 2), name)).title;
      const id = newId();
      await assets.put({ id, paperId: session.paper.id, name, type: 'application/pdf', data, addedAt: Date.now() });
      if (!inWorkspace(session.workspace.id)) throw new Error('Closed meanwhile.');
      await useWorkspace.getState().addDocument({ id, title, pages }, doc, options.at);
    } catch (error) {
      void doc.loadingTask.destroy();
      if (inWorkspace(session.workspace.id)) throw error;
    }
  }).catch((error) => complain(name, error));
  void requestDurableStorage();
}

export async function addFromLibrary(paper: Paper, at?: Point) {
  const data = await paperFiles.get(paper.id);
  if (data) await addPdf(data, paper.fileName, { title: paper.title, ...(at ? { at } : {}) });
  else useUi.getState().toast('This paper’s file is missing from storage.', { tone: 'error' });
}

async function addPicture(blob: Blob, name: string, at: Point) {
  const { session } = useWorkspace.getState();
  if (!session) return;
  try {
    const picture = await readPicture(blob).catch(() => {
      throw Object.assign(new Error('This picture could not be read. Save it as PNG or JPEG and try again.'), { name: 'PictureError' });
    });
    await placePicture(picture, name, at);
  } catch (error) { complain(name || 'Picture', error); }
}

/** Stores a picture and puts it on the canvas, centred on a point. */
export async function placePicture({ data, type, w, h }: Picture, name: string, at: Point) {
  const { session } = useWorkspace.getState();
  if (!session) return;
  const asset = newId();
  await assets.put({ id: asset, paperId: session.paper.id, name, type, data, addedAt: Date.now() });
  const now = useWorkspace.getState();
  const spot = toPage(now.layout, at);
  if (now.session?.workspace.id !== session.workspace.id || !spot) return;
  const scale = Math.min(0.75, PICTURE.w / w, PICTURE.h / h);
  const time = Date.now();
  const item: ImageAnnotation = {
    id: newId(), workspaceId: session.workspace.id, type: 'image', asset, name, page: spot.page, z: takeZ(), color: '#000000', opacity: 1, createdAt: time, updatedAt: time,
    x: spot.x - (w * scale) / 2, y: spot.y - (h * scale) / 2, w: w * scale, h: h * scale,
  };
  now.commit([reanchor(item, now.layout)]);
  useTools.getState().setTool('select');
  now.select([item.id]);
}

/** Text becomes a note. */
function addText(text: string) {
  const w = useWorkspace.getState();
  const c = middle();
  const at = toPage(w.layout, { x: c.x - NOTE_WIDTH / 2, y: c.y - 40 });
  if (!at || !text.trim()) return;
  const note = reanchor(makeNote(at, 'note', undefined, text.trim().slice(0, 20_000)), w.layout);
  w.commit([note]);
  useTools.getState().setTool('select');
  w.select([note.id]);
}

/** Files that were picked, pasted or dropped while a paper is open. */
export async function addFiles(files: File[], at?: Point) {
  const wrong = files.filter((f) => !isPdf(f) && !isPicture(f));
  if (wrong.length) useUi.getState().toast('Only PDFs and pictures can go on the canvas.', { tone: 'error' });
  let step = 0;
  for (const file of files) {
    if (isPdf(file)) {
      try { await addPdf(await file.arrayBuffer(), file.name, at ? { at } : {}); } catch (error) { complain(file.name, error); }
    } else if (isPicture(file)) {
      const c = at ?? middle();
      await addPicture(file, file.name, { x: c.x + step * 24, y: c.y + step * 24 });
      step++;
    }
  }
}

// ---------------------------------------------------------------------------------------
// Copy and paste

/** Copied items themselves, so pasting works after the originals are cut. */
let items: Annotation[] = [];
/** What was put on the system's clipboard for them. If that has changed, something else was copied since. */
let marker = '';

const plain = (s: string) => s.replace(/\r\n/g, '\n').trim();

export function copyItems(copied: Annotation[]) {
  items = copied;
  const words = copied.flatMap((a) => (a.type === 'note' || a.type === 'text' ? [a.text] : a.type === 'math' ? [`$${a.latex}$`] : [])).join('\n\n').trim();
  marker = words || `Copied from Marginalia (${copied.length})`;
  // When the browser refuses, the items still paste as long as the clipboard holds no file.
  navigator.clipboard?.writeText(marker).catch(() => { marker = ''; });
}

async function pasteItems() {
  const { session } = useWorkspace.getState();
  if (!session) return;
  const copies: Annotation[] = [];
  for (const a of items) {
    if (a.type !== 'image') { copies.push(a); continue; }
    const file = await assets.get(a.asset);
    if (!file) continue;
    if (file.paperId === session.paper.id) { copies.push(a); continue; }
    // Each paper owns its files, so deleting one never empties another.
    const id = newId();
    await assets.put({ ...file, id, paperId: session.paper.id, addedAt: Date.now() });
    copies.push({ ...a, asset: id });
  }
  if (!inWorkspace(session.workspace.id)) return;
  useWorkspace.getState().paste(copies);
  const now = useWorkspace.getState();
  // The next paste lands beside this one.
  items = [...now.selection].flatMap((id) => now.annotations.get(id) ?? []);
}

/** Pastes whatever was copied last: files, a picture, items from a canvas, or text. */
export async function paste(content: { files: File[]; text: string }) {
  if (content.files.length) return addFiles(content.files);
  const text = plain(content.text);
  if (items.length && (!text || !marker || text === plain(marker))) return pasteItems();
  addText(text);
}

/** For the Paste button, where the browser may ask before showing the clipboard. */
export async function pasteFromClipboard() {
  try {
    const files: File[] = [];
    let text = '';
    if (navigator.clipboard.read) {
      for (const item of await navigator.clipboard.read()) {
        const picture = item.types.find((t) => t.startsWith('image/'));
        if (picture) files.push(new File([await item.getType(picture)], 'Pasted picture', { type: picture }));
        else if (item.types.includes('text/plain')) text ||= await (await item.getType('text/plain')).text();
      }
    } else text = await navigator.clipboard.readText();
    if (!files.length && !text.trim() && !items.length) { useUi.getState().toast('There is no picture or text to paste.'); return; }
    await paste({ files, text });
  } catch {
    useUi.getState().toast('This browser did not let the app read the clipboard. Try Ctrl V, or add the picture as a file.', { tone: 'error' });
  }
}
