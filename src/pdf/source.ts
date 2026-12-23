import type { Id } from '../model/types';
import { assets } from '../db/repository';
import { documentAt, type CanvasDocument } from '../store/documents';
import { openPdf, type PDFDocumentProxy, type PDFPageProxy } from './pdfjs';

/** Every PDF on a canvas read as one, by page index. Added PDFs are opened when first needed. */
export class PageSource {
  private added = new Map<Id, Promise<PDFDocumentProxy>>();
  constructor(readonly main: PDFDocumentProxy, public documents: CanvasDocument[]) {}

  /** Hands over a PDF that is open already. */
  keep(id: Id, doc: PDFDocumentProxy) { this.added.set(id, Promise.resolve(doc)); }

  open(id: Id | null): Promise<PDFDocumentProxy> {
    if (id === null) return Promise.resolve(this.main);
    let doc = this.added.get(id);
    if (!doc) {
      doc = assets.get(id).then((file) => {
        if (!file) throw new Error('This PDF’s file is missing from storage.');
        return openPdf(file.data);
      });
      doc.catch(() => this.added.delete(id));
      this.added.set(id, doc);
    }
    return doc;
  }

  /** Counts from 1, as PDF.js does. */
  async getPage(number: number): Promise<PDFPageProxy> {
    const d = documentAt(this.documents, number - 1);
    return (await this.open(d.id)).getPage(number - d.start);
  }

  destroy() {
    for (const doc of [Promise.resolve(this.main), ...this.added.values()]) void doc.then((d) => d.loadingTask.destroy(), () => {});
  }
}
