import { Link2Off, LocateFixed, Trash2 } from 'lucide-react';
import type { Annotation } from '../model/types';
import { NOTE_KINDS, type NoteKind } from '../model/types';
import { shown, useTheme } from '../theme';
import { documents, useWorkspace } from '../store/workspace';
import { COLOR_NAMES, HIGHLIGHTS, INKS } from '../store/tools';
import { capital, pageName } from '../store/documents';
import { setNoteKind } from './NoteKindPicker';

const NAMES = (a: Annotation): string => {
  switch (a.type) {
    case 'ink': return a.marker ? 'Highlighter stroke' : 'Pen stroke';
    case 'markup': return { highlight: 'Highlight', underline: 'Underline', strike: 'Strikethrough' }[a.kind];
    case 'shape': return a.kind === 'rect' ? 'Rectangle' : 'Ellipse';
    case 'line': return a.kind === 'arrow' ? 'Arrow' : 'Line';
    case 'note': return 'Note';
    case 'text': return 'Text box';
    case 'math': return 'Formula';
    case 'image': return 'Picture';
  }
};

/** Properties of whatever is selected on the canvas. */
export function Inspector() {
  const selection = useWorkspace((s) => s.selection);
  const annotations = useWorkspace((s) => s.annotations);
  const all = useWorkspace(documents);
  const dark = useTheme((s) => s.dark);
  const items = [...selection].flatMap((id) => annotations.get(id) ?? []);
  const { commit, removeSelected, jumpTo } = useWorkspace.getState();
  const first = items[0];
  if (!first) return null;
  const one = items.length === 1 ? first : null;
  const key = `props:${items.map((a) => a.id).join()}`;
  const change = (fn: (a: Annotation) => Annotation) => commit(items.map(fn), key);

  const soft = items.every((a) => (a.type === 'markup' && a.kind === 'highlight') || (a.type === 'ink' && a.marker));
  const colored = items.filter((a) => a.type !== 'note' && a.type !== 'image');
  const sized = items.filter((a) => a.type === 'text' || a.type === 'math');
  const wide = items.filter((a) => a.type === 'ink' || a.type === 'shape' || a.type === 'line');
  const maxWidth = items.some((a) => a.type === 'ink' && a.marker) ? 30 : 8;

  return (
    <section className="inspector" aria-label="Selected item">
      <header>
        <h2>{one ? NAMES(one) : `${items.length} items`}</h2>
        <span>{one ? capital(pageName(all, one.page)) : ''}</span>
        <button className="icon" aria-label="Delete" title="Delete" onClick={removeSelected}><Trash2 /></button>
      </header>
      {one?.type === 'markup' && (
        <textarea key={one.id} className="field" rows={2} defaultValue={one.comment} placeholder="Comment on this passage" aria-label="Comment"
          onChange={(e) => { const now = useWorkspace.getState().annotations.get(one.id); if (now?.type === 'markup') commit([{ ...now, comment: e.target.value }], `comment:${one.id}`); }} />
      )}
      {one?.type === 'note' && (
        <div className="row"><label>Kind
          <select value={one.kind} onChange={(e) => setNoteKind(one, e.target.value as NoteKind)}>{NOTE_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}</select>
        </label></div>
      )}
      {one?.type === 'note' && (one.anchor
        ? (
          <div className="row anchor-row">
            <button className="link" onClick={() => jumpTo([{ page: one.anchor!.page, x: one.anchor!.x - 30, y: one.anchor!.y - 8, w: 60, h: 16 }])}><LocateFixed />Linked to {pageName(all, one.anchor.page)}</button>
            <button className="icon" title="Unlink" aria-label="Unlink from the passage" onClick={() => { const { anchor: _drop, ...free } = one; commit([free]); }}><Link2Off /></button>
          </div>
        )
        : <p className="quiet">Drag the dot above the note onto a passage to link it.</p>)}
      {colored.length > 0 && (
        <div className="row bar-swatches" role="group" aria-label="Colour">
          {(soft ? HIGHLIGHTS : INKS).map((c) => <button key={c} className="swatch" style={{ background: shown(c, dark && !soft) }} aria-label={`Colour ${COLOR_NAMES[c]}`} aria-pressed={colored[0]!.color === c} onClick={() => commit(colored.map((a) => ({ ...a, color: c })))} />)}
          <label className="swatch swatch-custom" title="Any colour"><input type="color" aria-label="Custom colour" value={colored[0]!.color} onChange={(e) => commit(colored.map((a) => ({ ...a, color: e.target.value })), key)} /></label>
        </div>
      )}
      {wide.length > 0 && (
        <label className="slider">Thickness
          <input type="range" min={0.5} max={maxWidth} step={0.1} value={(wide[0] as { width: number }).width} onChange={(e) => change((a) => ('width' in a ? { ...a, width: Number(e.target.value) } : a))} />
          <output>{(wide[0] as { width: number }).width.toFixed(1)}</output>
        </label>
      )}
      {sized.length > 0 && (
        <label className="slider">Size
          <input type="range" min={7} max={48} step={1} value={(sized[0] as { size: number }).size} onChange={(e) => change((a) => ('size' in a ? { ...a, size: Number(e.target.value) } : a))} />
          <output>{Math.round((sized[0] as { size: number }).size)}</output>
        </label>
      )}
      {items.some((a) => a.type !== 'text' && a.type !== 'math' && a.type !== 'note') && (
        <label className="slider">Opacity
          <input type="range" min={0.1} max={1} step={0.05} value={first.opacity} onChange={(e) => change((a) => (a.type === 'note' ? a : { ...a, opacity: Number(e.target.value) }))} />
          <output>{Math.round(first.opacity * 100)}%</output>
        </label>
      )}
      {one?.type === 'shape' && <label className="check"><input type="checkbox" checked={one.fill} onChange={(e) => commit([{ ...one, fill: e.target.checked }])} />Fill</label>}
    </section>
  );
}
