import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Minus, MoveHorizontal, Plus, Maximize, Check, FileMinus, LoaderCircle, TriangleAlert } from 'lucide-react';
import { documents, removedPages, useWorkspace } from '../store/workspace';
import { useView } from '../store/view';
import { visibleWorld, intersects } from '../canvas/viewport';
import { groupOf, rowOf } from '../canvas/layout';
import { documentAt, pageName } from '../store/documents';
import { Menu } from './Menu';
import { listPages, parsePages } from './pageRanges';
import { turn } from './keyboard';
import { useUi } from '../store/ui';

export function BottomBar() {
  const page = useWorkspace((s) => s.page);
  const all = useWorkspace(documents);
  const layout = useWorkspace((s) => s.layout);
  const save = useWorkspace((s) => s.save);
  const zoom = useView((v) => Math.round(v.zoom * 100));
  const lost = useView((v) => {
    if (!v.stage.w || !layout.placed.length) return false;
    const seen = visibleWorld(v, v.stage);
    return !layout.placed.some((p) => intersects(p, seen));
  });
  const [typed, setTyped] = useState<string | null>(null);
  useEffect(() => setTyped(null), [page]);
  const w = useWorkspace.getState();
  const removed = useWorkspace(removedPages);
  const row = rowOf(layout, page);
  // Numbers count within the PDF being read.
  const { start, count: pages, title } = documentAt(all, page);
  const order = groupOf(layout, page)?.order ?? [];
  const go = () => {
    const n = Number(typed);
    if (typed !== null && Number.isInteger(n) && n >= 1) w.goToPage(start + Math.min(n, pages) - 1);
    setTyped(null);
  };

  const removeSeveral = () => useUi.getState().show({
    kind: 'prompt', title: 'Remove pages from the canvas', label: `Pages${all.length > 1 ? ` of “${title}”` : ''}, such as 3, 8-12 (of ${pages}). The PDF itself doesn’t change.`, value: '', action: 'Remove',
    run: (text) => {
      const chosen = parsePages(text, pages);
      if (chosen) w.removePages(chosen.map((p) => start + p));
      else useUi.getState().toast(`Use page numbers from 1 to ${pages}, such as ${listPages([2, 7, 8, 9, 10, 11].filter((p) => p < pages)) || '1'}.`, { tone: 'error' });
    },
  });

  return (
    <footer className="bottom">
      {lost && <button className="bottom-back" onClick={() => w.goToPage(page)}>Back to {pageName(all, page)}</button>}
      <div className="bottom-group" role="group" aria-label="Pages">
        <button className="icon" aria-label="Previous page" title="Previous page (Page Up)" disabled={row[0] === order[0]} onClick={() => w.goToPage(turn(-1))}><ChevronLeft /></button>
        <label className="page-field">
          <input
            value={typed ?? page - start + 1} inputMode="numeric" aria-label="Page number" size={Math.max(2, String(pages).length)}
            onFocus={(e) => e.target.select()} onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))} onBlur={go}
            onKeyDown={(e) => { if (e.key === 'Enter') { go(); e.currentTarget.blur(); } if (e.key === 'Escape') { setTyped(null); e.currentTarget.blur(); } }}
          />
          <span title={title}>of {pages}</span>
        </label>
        <button className="icon" aria-label="Next page" title="Next page (Page Down)" disabled={row.at(-1) === order.at(-1)} onClick={() => w.goToPage(turn(1))}><ChevronRight /></button>
        <Menu className={`icon ${removed.length ? 'has-removed' : ''}`} label={removed.length ? `Remove or bring back pages (${removed.length} removed)` : 'Remove pages'} button={<><FileMinus />{removed.length > 0 && <em>{removed.length}</em>}</>}>
          {row.map((p) => <button key={p} role="menuitem" disabled={layout.order.length < 2} onClick={() => w.removePages([p])}>Remove {pageName(all, p)}</button>)}
          <button role="menuitem" disabled={layout.order.length < 2} onClick={removeSeveral}>Remove several pages…</button>
          {removed.length > 0 && (
            <>
              <hr />
              <span className="menu-label">Removed from the canvas</span>
              <span className="menu-list">
                {removed.map((p) => <button key={p} role="menuitem" onClick={() => w.restorePages([p])}>Bring back {pageName(all, p)}</button>)}
              </span>
              {removed.length > 1 && <button role="menuitem" onClick={() => w.restorePages()}>Bring back all {removed.length}</button>}
            </>
          )}
        </Menu>
      </div>
      <i className="bar-line" />
      <div className="bottom-group" role="group" aria-label="Zoom">
        <button className="icon zoom-step" aria-label="Zoom out" title="Zoom out (−)" onClick={() => w.zoomTo(useView.getState().zoom / 1.2)}><Minus /></button>
        <button className="zoom" title="Actual size (0)" onClick={() => w.zoomTo(1)}>{zoom}%</button>
        <button className="icon zoom-step" aria-label="Zoom in" title="Zoom in (+)" onClick={() => w.zoomTo(useView.getState().zoom * 1.2)}><Plus /></button>
        <button className="icon" aria-label="Fit page" title="Fit page (1)" onClick={() => w.fitView('page')}><Maximize /></button>
        <button className="icon" aria-label="Fit width" title="Fit width (2)" onClick={() => w.fitView('width')}><MoveHorizontal /></button>
      </div>
      <i className="bar-line" />
      <span className={`saved is-${save.status}`} role="status" title={save.status === 'failed' ? save.message : 'Changes are saved in this browser as you make them'}>
        {save.status === 'saved' ? <><Check />Saved</> : save.status === 'saving' ? <><LoaderCircle />Saving</> : <><TriangleAlert />Not saved</>}
      </span>
    </footer>
  );
}
