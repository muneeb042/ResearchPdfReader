import 'fake-indexeddb/auto';
import { createCanvas, Path2D } from '@napi-rs/canvas';
import { readFileSync, existsSync } from 'node:fs';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';

// The app draws to canvases it creates itself, so tests only need these two browser pieces.
Object.assign(globalThis, {
  Path2D,
  document: { createElement: (tag: string) => { if (tag !== 'canvas') throw new Error(tag); return createCanvas(1, 1); }, getElementsByTagName: () => [] },
});

export const toBuffer = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

/** Real papers aren't kept in the repo. Point PAPERS_DIR at some to run those tests too. */
export const paperPath = (name: string) => {
  const path = `${process.env.PAPERS_DIR ?? ''}/${name}`;
  return process.env.PAPERS_DIR && existsSync(path) ? path : null;
};
export const readPaper = (path: string) => toBuffer(readFileSync(path));

/** A small two-column paper with headings, made on the fly. */
export async function samplePaper(pages = 6): Promise<ArrayBuffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle('A Sample Paper on Token Pruning');
  pdf.setAuthor('Ada Example, Ben Sample');
  const body = await pdf.embedFont(StandardFonts.TimesRoman);
  const bold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  for (let n = 0; n < pages; n++) {
    const page = pdf.addPage([612, 792]);
    let y = 720;
    if (n === 0) { page.drawText('A Sample Paper on Token Pruning', { x: 150, y, font: bold, size: 18 }); y -= 50; }
    page.drawText(`${n + 1} Section Number${n + 1}`, { x: 54, y, font: bold, size: 12 });
    const top = y - 20;
    for (const [column, x] of [54, 318].entries()) {
      let at = top;
      for (let p = 0; p < 3; p++) {
        for (const line of [
          `Paragraph ${p + 1} of column ${column + 1} on page ${n + 1} begins here with com-`,
          'pression of visual tokens, as shown by Smith et al. in',
          `earlier work. The second sentence number ${n}${column}${p} follows it. A`,
          'third one closes the paragraph.',
        ]) { page.drawText(line, { x, y: at, font: body, size: 10 }); at -= 12; }
        at -= 12;
      }
    }
  }
  return toBuffer(await pdf.save());
}
