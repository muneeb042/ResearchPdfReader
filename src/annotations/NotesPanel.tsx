import { useMemo, useState } from 'react';
import type { Annotation, NoteKind } from '../model/types';
import { NOTE_KINDS, noteKind } from '../model/types';
import { documents, onCanvas, removedPages, useWorkspace } from '../store/workspace';
import { isNarrow, useUi } from '../store/ui';
import { capital, pageName } from '../store/documents';
import { RichText } from '../ui/RichText';

type Filter = 'all' | 'highlights' | NoteKind;

/** Everything written or marked in this workspace, in reading order. */
export function NotesPanel() {
  const annotations = useWorkspace((s) => s.annotations);
  const selection = useWorkspace((s) => s.selection);
  const [filter, setFilter] = useState<Filter>('all');
  const removed = useWorkspace(removedPages);
  const all = useWorkspace(documents);
  const everything = useMemo(() => [...annotations.values()]
    .filter((a) => a.type === 'markup' || a.type === 'note' || a.type === 'text' || a.type === 'math')
    .sort((a, b) => a.page - b.page || top(a) - top(b)), [annotations]);
  const written = everything.filter((a) => !removed.length || onCanvas(a, useWorkspace.getState().layout.order));
  const away = everything.length - written.length;
  const awayLine = away > 0 && <p className="quiet">{away} more on removed pages. <button className="link" onClick={() => useWorkspace.getState().restorePages()}>Bring all pages back</button></p>;
  const kinds = NOTE_KINDS.filter((k) => written.some((a) => a.type === 'note' && a.kind === k.kind));
  const shown = written.filter((a) => filter === 'all' || (filter === 'highlights' ? a.type === 'markup' : a.type === 'note' && a.kind === filter));

  if (!written.length) return (
    <div className="panel-empty">
      <h3>Your notes will collect here</h3>
      <p>Select text to highlight it or put a note beside it. Press N for a note, or P to write by hand.</p>
      {awayLine}
    </div>
  );

  const go = (a: Annotation) => {
    const w = useWorkspace.getState();
    if (a.type === 'markup') w.jumpTo(a.quads);
    else if ('x' in a) w.jumpTo([{ page: a.page, x: a.x, y: a.y, w: a.w, h: a.h }]);
    w.select([a.id]);
    if (isNarrow()) useUi.getState().toggleSide(false);
  };

  let page = -1;
  return (
    <div className="notes" data-scroll>
      <div className="notes-filter">
        <select value={filter} aria-label="Show" onChange={(e) => setFilter(e.target.value as Filter)}>
          <option value="all">Everything ({written.length})</option>
          <option value="highlights">Marked text</option>
          {kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
        </select>
        <button className="link" onClick={() => useUi.getState().show({ kind: 'export' })}>Export</button>
      </div>
      {shown.map((a) => {
        const heading = a.page !== page ? <h3 className="notes-page">{capital(pageName(all, page = a.page))}</h3> : null;
        return (
          <div key={a.id}>
            {heading}
            <button className={`entry entry-${a.type}`} aria-pressed={selection.has(a.id)} onClick={() => go(a)}>
              {a.type === 'markup' && <><span className="entry-quote" style={{ borderColor: a.color }}>{a.text}</span>{a.comment && <span className="entry-text">{a.comment}</span>}</>}
              {a.type === 'note' && <><span className="entry-kind"><i style={{ background: a.color }} />{noteKind(a.kind).label}</span><span className="entry-text">{a.text ? <RichText text={a.text} /> : 'Empty note'}</span></>}
              {a.type === 'text' && <span className="entry-text"><RichText text={a.text} /></span>}
              {a.type === 'math' && <span className="entry-text"><RichText text={`$${a.latex || '\\square'}$`} /></span>}
            </button>
          </div>
        );
      })}
      {!shown.length && <p className="quiet">Nothing of this kind yet.</p>}
      {awayLine}
    </div>
  );
}

const top = (a: Annotation) => (a.type === 'markup' ? a.quads[0]?.y ?? 0 : 'y' in a ? a.y : 0);
