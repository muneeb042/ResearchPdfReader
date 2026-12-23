import { useEffect, useState } from 'react';
import { documents, removedPages, useWorkspace } from '../store/workspace';
import { useLibrary } from '../store/library';
import { isNarrow, useUi } from '../store/ui';
import { authorLine } from '../library/PaperRow';
import type { PDFDocumentProxy } from './pdfjs';

interface Entry { title: string; level: number; page: number; y: number }

/** Reads the PDF's own bookmarks, resolving each to a page and height. */
async function readBookmarks(doc: PDFDocumentProxy): Promise<Entry[]> {
  const out: Entry[] = [];
  const visit = async (nodes: Awaited<ReturnType<PDFDocumentProxy['getOutline']>>, level: number): Promise<void> => {
    for (const node of nodes ?? []) {
      try {
        const dest = typeof node.dest === 'string' ? await doc.getDestination(node.dest) : node.dest;
        if (dest) {
          const index = typeof dest[0] === 'number' ? dest[0] : await doc.getPageIndex(dest[0]);
          const viewport = (await doc.getPage(index + 1)).getViewport({ scale: 1 });
          // XYZ keeps its height in the fourth place, FitH and FitBH in the third.
          const height = (dest as unknown[])[/^FitB?H$/.test((dest[1] as { name: string }).name) ? 2 : 3];
          const top = typeof height === 'number' ? viewport.convertToViewportPoint(0, height)[1]! : 0;
          out.push({ title: node.title, level, page: index, y: Math.max(0, top) });
        }
      } catch { /* A broken bookmark is skipped; the rest still work. */ }
      if (level < 4) await visit(node.items, level + 1);
    }
  };
  await visit(await doc.getOutline(), 1);
  return out;
}

export function OutlinePanel() {
  const source = useWorkspace((s) => s.session?.source);
  const paperId = useWorkspace((s) => s.session?.paper.id);
  const text = useWorkspace((s) => s.text);
  const page = useWorkspace((s) => s.page);
  const all = useWorkspace(documents);
  const removed = useWorkspace(removedPages);
  const paper = useLibrary((s) => s.papers.find((p) => p.id === paperId));
  /** Bookmarks of each PDF on the canvas, by its id. */
  const [bookmarks, setBookmarks] = useState<ReadonlyMap<string | null, Entry[]>>(new Map());

  useEffect(() => {
    if (!source) return;
    let gone = false;
    setBookmarks(new Map());
    for (const d of all) {
      source.open(d.id).then(readBookmarks).catch(() => []).then((b) => {
        if (!gone) setBookmarks((m) => new Map(m).set(d.id, b.map((e) => ({ ...e, page: e.page + d.start }))));
      });
    }
    return () => { gone = true; };
  }, [source, all]);

  const parts = all.map((d) => {
    const own = bookmarks.get(d.id);
    const inside = (e: { page: number }) => e.page >= d.start && e.page < d.start + d.count;
    const entries: Entry[] = own?.length ? own : (text?.headings ?? []).filter(inside);
    return { ...d, entries, reading: !own || !text?.pages.some((p) => p && inside(p)), current: inside({ page }) ? entries.findLastIndex((e) => e.page <= page) : -1 };
  });
  return (
    <div className="outline" data-scroll>
      {paper && (
        <div className="about">
          <h2>{paper.title}</h2>
          <p>{[authorLine(paper), paper.year].filter(Boolean).join(', ')}</p>
          {(paper.doi || paper.source) && <p>{paper.doi ? `DOI ${paper.doi}` : paper.source}</p>}
          <button className="link" onClick={() => useUi.getState().show({ kind: 'details', paperId: paper.id })}>Edit details</button>
        </div>
      )}
      {parts.map((d) => (
        <section key={d.id ?? 'paper'}>
          {d.id !== null && <h3 className="outline-title"><button onClick={() => useWorkspace.getState().goToPage(d.start)}>{d.title}</button></h3>}
          {d.entries.map((e, i) => (
            <button key={`${e.page}-${i}`} className={`outline-item ${removed.includes(e.page) ? 'is-removed' : ''}`} title={removed.includes(e.page) ? 'This page was removed from the canvas' : undefined} style={{ paddingLeft: 12 + (e.level - 1) * 14 }} aria-current={i === d.current ? 'true' : undefined}
              onClick={() => { useWorkspace.getState().goToPage(e.page, { y: Math.max(1, e.y) }); if (isNarrow()) useUi.getState().toggleSide(false); }}>
              <span>{e.title}</span><em>{e.page - d.start + 1}</em>
            </button>
          ))}
          {!d.entries.length && (d.reading
            ? <p className="quiet">Reading the {d.id === null ? 'paper' : 'PDF'}…</p>
            : <p className="quiet">No headings were found in this {d.id === null ? 'paper' : 'PDF'}. It has {d.count} {d.count === 1 ? 'page' : 'pages'}.</p>)}
        </section>
      ))}
    </div>
  );
}
