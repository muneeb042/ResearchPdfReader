import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';

const inBrowser = typeof window !== 'undefined' && typeof Worker !== 'undefined';
if (inBrowser) pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const asset = (folder: string) => `${import.meta.env?.BASE_URL ?? '/'}pdfjs/${folder}/`;

export class PdfOpenError extends Error { override name = 'PdfOpenError'; }

/** Opens a PDF. The bytes are copied because PDF.js hands the buffer to its worker. */
export async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  try {
    return await pdfjs.getDocument({
      data: new Uint8Array(data.slice(0)),
      ...(inBrowser
        ? {
            cMapUrl: asset('cmaps'),
            standardFontDataUrl: asset('standard_fonts'),
            wasmUrl: asset('wasm'),
            iccUrl: asset('iccs'),
          }
        : { verbosity: 0 }),
    }).promise;
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'PasswordException') {
      throw new PdfOpenError('This PDF is locked with a password. Save an unlocked copy and import that.');
    }
    if (name === 'InvalidPDFException') throw new PdfOpenError('This file is damaged or is not a PDF.');
    throw new PdfOpenError('This PDF could not be opened.');
  }
}

export type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
