import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Minus, MoveHorizontal, Plus, Maximize, Check, LoaderCircle, TriangleAlert } from 'lucide-react';
import { pageCount, useWorkspace } from '../store/workspace';
import { useView } from '../store/view';
import { visibleWorld, intersects } from '../canvas/viewport';
import { turn } from './keyboard';

export function BottomBar() {
  const page = useWorkspace((s) => s.page);
  const pages = useWorkspace(pageCount);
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
  const double = layout.mode === 'double';
  const lastShown = double ? Math.min(pages - 1, page - (page % 2) + 1) : page;
  const go = () => {
    const n = Number(typed);
    if (typed !== null && Number.isInteger(n) && n >= 1) w.goToPage(n - 1);
    setTyped(null);
  };

  return (
    <footer className="bottom">
      {lost && <button className="bottom-back" onClick={() => w.goToPage(page)}>Back to page {page + 1}</button>}
      <div className="bottom-group" role="group" aria-label="Pages">
        <button className="icon" aria-label="Previous page" title="Previous page (Page Up)" disabled={double ? page < 2 : page === 0} onClick={() => w.goToPage(turn(-1))}><ChevronLeft /></button>
        <label className="page-field">
          <input
            value={typed ?? page + 1} inputMode="numeric" aria-label="Page number" size={Math.max(2, String(pages).length)}
            onFocus={(e) => e.target.select()} onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))} onBlur={go}
            onKeyDown={(e) => { if (e.key === 'Enter') { go(); e.currentTarget.blur(); } if (e.key === 'Escape') { setTyped(null); e.currentTarget.blur(); } }}
          />
          <span>of {pages}</span>
        </label>
        <button className="icon" aria-label="Next page" title="Next page (Page Down)" disabled={lastShown >= pages - 1} onClick={() => w.goToPage(turn(1))}><ChevronRight /></button>
      </div>
      <i className="bar-line" />
      <div className="bottom-group" role="group" aria-label="Zoom">
        <button className="icon" aria-label="Zoom out" title="Zoom out (−)" onClick={() => w.zoomTo(useView.getState().zoom / 1.2)}><Minus /></button>
        <button className="zoom" title="Actual size (0)" onClick={() => w.zoomTo(1)}>{zoom}%</button>
        <button className="icon" aria-label="Zoom in" title="Zoom in (+)" onClick={() => w.zoomTo(useView.getState().zoom * 1.2)}><Plus /></button>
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
