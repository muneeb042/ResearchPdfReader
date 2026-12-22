import { useState } from 'react';
import { ChevronsUpDown, Copy, MessageSquareText, StickyNote, Strikethrough, Trash2, Underline } from 'lucide-react';
import { useWorkspace } from '../store/workspace';
import { useView } from '../store/view';
import { useLive } from '../canvas/live';
import { COLOR_NAMES, HIGHLIGHTS, INKS, useTools } from '../store/tools';
import { useAssistant } from '../store/assistant';
import { useUi } from '../store/ui';
import { expandRange, type Granularity } from '../pdf/text';
import { markSelection, noteOnSelection } from './create';
import { worldBounds } from './geometry';
import { union } from '../canvas/layout';
import type { Rect } from '../model/types';
import { copyText } from '../ui/clipboard';

/** Places a bar above a world rectangle, or below when there is no room. */
function useBarPosition(rect: Rect | null, width: number) {
  const view = useView();
  if (!rect) return null;
  const x = (rect.x + rect.w / 2 - view.x) * view.zoom;
  const top = (rect.y - view.y) * view.zoom;
  const bottom = (rect.y + rect.h - view.y) * view.zoom;
  if (bottom < 0 || top > view.stage.h) return null;
  const half = Math.min(width, view.stage.w - 16) / 2;
  return {
    left: Math.min(Math.max(x, half + 8), Math.max(half + 8, view.stage.w - half - 8)),
    top: top > 104 ? top - 48 : Math.min(bottom + 10, view.stage.h - 52),
  };
}

export function SelectionPopover() {
  const selection = useWorkspace((s) => s.textSelection);
  const busy = useLive((s) => s.busy);
  return selection && !busy ? <TextBar /> : <ItemBar />;
}

function TextBar() {
  const selection = useWorkspace((s) => s.textSelection)!;
  const layout = useWorkspace((s) => s.layout);
  const setRange = useWorkspace((s) => s.setTextRange);
  const markup = useTools((s) => s.styles.markup);
  const setStyle = useTools((s) => s.setStyle);
  const [unitMenu, setUnitMenu] = useState(false);

  const last = selection.quads.at(-1)!;
  const nearEnd = selection.quads.filter((q) => q.page === last.page);
  const rect = union(nearEnd.flatMap((q) => { const p = layout.byPage.get(q.page); return p ? [{ x: p.x + q.x, y: p.y + q.y, w: q.w, h: q.h }] : []; }));
  const place = useBarPosition(rect, 430);
  if (!place) return null;

  const grow = (unit: Granularity) => {
    const { text } = useWorkspace.getState();
    if (text) setRange(expandRange(text, selection.range, unit));
    setUnitMenu(false);
  };
  const highlight = (color: string) => { setStyle('markup', { color, kind: 'highlight' }); markSelection('highlight', color); };
  const askAbout = () => { useAssistant.getState().addSelection(); useUi.getState().openSide('assistant'); };

  return (
    <div className="bar" style={place} data-interactive role="toolbar" aria-label="Selected text">
      <span className="bar-swatches">
        {HIGHLIGHTS.slice(0, 5).map((c) => <button key={c} className="swatch" style={{ background: c }} title="Highlight" aria-label={`Highlight ${COLOR_NAMES[c]}`} aria-pressed={markup.color === c} onClick={() => highlight(c)} />)}
      </span>
      <i className="bar-line" />
      <button className="icon" title="Underline (U)" onClick={() => markSelection('underline', INKS[3]!)}><Underline /></button>
      <button className="icon" title="Strike through (K)" onClick={() => markSelection('strike', INKS[3]!)}><Strikethrough /></button>
      <button className="icon" title="Note beside this (N)" onClick={() => noteOnSelection(selection, useTools.getState().styles.note.kind)}><StickyNote /></button>
      <button className="icon" title="Copy" onClick={() => void copyText(selection.text)}><Copy /></button>
      <span className="menu-anchor">
        <button className="icon" title="Extend selection" aria-expanded={unitMenu} onClick={() => setUnitMenu(!unitMenu)}><ChevronsUpDown /></button>
        {unitMenu && (
          <span className="menu" role="menu">
            {(['sentence', 'paragraph', 'section'] as const).map((u) => <button key={u} role="menuitem" onClick={() => grow(u)}>Whole {u}</button>)}
          </span>
        )}
      </span>
      <i className="bar-line" />
      <button className="bar-ask" title="Add to the question (A)" onClick={askAbout}><MessageSquareText />Ask</button>
    </div>
  );
}

/** Quick actions for one selected highlight; other items use the panel on the right. */
function ItemBar() {
  const selection = useWorkspace((s) => s.selection);
  const annotations = useWorkspace((s) => s.annotations);
  const layout = useWorkspace((s) => s.layout);
  const editing = useWorkspace((s) => s.editing);
  const busy = useLive((s) => s.busy);
  const items = [...selection].flatMap((id) => annotations.get(id) ?? []);
  const rect = union(items.flatMap((a) => worldBounds(a, layout) ?? []));
  const only = items.length === 1 ? items[0]! : null;
  // Leave room for the link grip that sits above a note.
  const lifted = rect && only?.type === 'note' ? { ...rect, y: rect.y - 26 / useView.getState().zoom, h: rect.h + 26 / useView.getState().zoom } : rect;
  const place = useBarPosition(lifted, only?.type === 'markup' ? 330 : 220);
  if (!place || !items.length || editing || busy) return null;

  const { commit, removeSelected } = useWorkspace.getState();
  const colors = items.every((a) => a.type === 'markup' && a.kind === 'highlight' || a.type === 'ink' && a.marker) ? HIGHLIGHTS : INKS;
  const recolor = (color: string) => commit(items.filter((a) => a.type !== 'note').map((a) => ({ ...a, color })));
  const askAbout = () => {
    for (const a of items) {
      if (a.type === 'markup') useAssistant.getState().addContext({ id: a.id, kind: 'text', page: a.page, text: a.text, quads: a.quads });
      else if (a.type === 'note' || a.type === 'text') useAssistant.getState().addContext({ id: a.id, kind: 'note', page: a.page, text: a.text });
      else if (a.type === 'math') useAssistant.getState().addContext({ id: a.id, kind: 'note', page: a.page, text: `$${a.latex}$` });
    }
    useUi.getState().openSide('assistant');
  };
  const canAsk = items.some((a) => a.type === 'markup' || ((a.type === 'note' || a.type === 'text') && a.text) || (a.type === 'math' && a.latex));

  return (
    <div className="bar" style={place} data-interactive role="toolbar" aria-label="Selected items">
      {items.some((a) => a.type !== 'note') && (
        <>
          <span className="bar-swatches">
            {colors.slice(0, 5).map((c) => <button key={c} className="swatch" style={{ background: c }} title="Colour" aria-label={`Colour ${COLOR_NAMES[c]}`} aria-pressed={items[0]!.color === c} onClick={() => recolor(c)} />)}
          </span>
          <i className="bar-line" />
        </>
      )}
      {only?.type === 'markup' && (
        <button className="icon" title="Note beside this" onClick={() => noteOnSelection({ quads: only.quads, text: only.text, range: { from: { page: 0, index: 0 }, to: { page: 0, index: 0 } } }, useTools.getState().styles.note.kind)}><StickyNote /></button>
      )}
      {items.every((a) => a.type !== 'markup') && <button className="icon" title="Duplicate (Ctrl+D)" onClick={() => useWorkspace.getState().duplicate(selection)}><Copy /></button>}
      <button className="icon" title="Delete" onClick={removeSelected}><Trash2 /></button>
      {canAsk && (<><i className="bar-line" /><button className="bar-ask" onClick={askAbout}><MessageSquareText />Ask</button></>)}
    </div>
  );
}

