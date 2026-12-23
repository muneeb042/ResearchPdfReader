import { useEffect, useRef } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useFind } from '../pdf/find';
import { useUi } from '../store/ui';
import { removedPages, useWorkspace } from '../store/workspace';

export function FindBar() {
  const { query, hits, current, search, step, clear } = useFind();
  const ready = useWorkspace((s) => s.text !== null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); field.current?.select(); return () => useFind.getState().clear(); }, []);
  const removed = useWorkspace(removedPages);
  useEffect(() => useFind.getState().refresh(), [removed]);
  const close = () => { clear(); useUi.getState().setFind(false); };
  return (
    <div className="find" role="search">
      <input ref={field} value={query} placeholder={ready ? 'Find in this paper' : 'Reading the text…'} disabled={!ready} aria-label="Find in this paper"
        onChange={(e) => search(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') step(e.shiftKey ? -1 : 1); if (e.key === 'Escape') close(); }} />
      <output>{query ? (hits.length ? `${current + 1} of ${hits.length}` : 'No matches') : ''}</output>
      <button className="icon" aria-label="Previous match" disabled={!hits.length} onClick={() => step(-1)}><ChevronUp /></button>
      <button className="icon" aria-label="Next match" disabled={!hits.length} onClick={() => step(1)}><ChevronDown /></button>
      <button className="icon" aria-label="Close" onClick={close}><X /></button>
    </div>
  );
}
