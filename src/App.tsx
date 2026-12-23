import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { Stage } from './canvas/Stage';
import { BottomBar } from './ui/BottomBar';
import { Dialogs, Toasts } from './ui/Dialogs';
import { FindBar } from './ui/FindBar';
import { SidePanel } from './ui/SidePanel';
import { Tabs, ToolOptions, Toolbar } from './ui/Toolbar';
import { LibraryHome } from './library/LibraryHome';
import { addFiles, addFromLibrary } from './canvas/addToCanvas';
import { screenToWorld } from './canvas/viewport';
import { importAndOpen, LibrarySidebar, PAPER_MIME } from './library/LibrarySidebar';
import { useLibrary } from './store/library';
import { useUi } from './store/ui';
import { useView } from './store/view';
import { useWorkspace } from './store/workspace';

export function App() {
  const phase = useWorkspace((s) => s.phase);
  const library = useUi((s) => s.library);
  const side = useUi((s) => s.side);
  const find = useUi((s) => s.find);
  const importing = useLibrary((s) => s.importing);
  const dropping = useFileDrop();
  const open = phase.kind === 'open';

  return (
    <div className={`app${library ? ' has-library' : ''}${side && open ? ' has-side' : ''}`}>
      {library && <LibrarySidebar />}
      <div className="centre">
        <Toolbar />
        <Tabs />
        <div className="centre-body">
          {phase.kind === 'empty' && <LibraryHome />}
          {phase.kind === 'loading' && <main className="home home-wait" aria-busy="true"><LoaderCircle /><p>Opening {phase.title || 'your paper'}</p></main>}
          {phase.kind === 'error' && (
            <main className="home home-wait" role="alert">
              <p>{phase.message}</p>
              <div className="button-row">
                <button className="button" onClick={() => void useWorkspace.getState().openPaper(phase.paperId)}>Try again</button>
                <button className="button" onClick={() => void useWorkspace.getState().goHome()}>Back to the library</button>
              </div>
            </main>
          )}
          {open && <><Stage /><ToolOptions />{find && <FindBar />}<BottomBar /></>}
          {importing.length > 0 && (
            <div className="importing" role="status">{importing.map((j, i) => <p key={i}><LoaderCircle /><span>{j.name}</span><em>{j.state}</em></p>)}</div>
          )}
        </div>
      </div>
      {side && open && <SidePanel />}
      {(library || (side && open)) && <button className="scrim" aria-label="Close panel" onClick={() => { useUi.getState().toggleLibrary(false); useUi.getState().toggleSide(false); }} />}
      {dropping && <div className="drop"><p>{open ? 'Drop to add to this canvas' : 'Drop to import'}</p>{open && library && <small>Drop on the library to import it as its own paper</small>}</div>}
      <Dialogs />
      <Toasts />
    </div>
  );
}

/** Where on the open canvas something was dropped. Null when there is no canvas, or it was dropped on the library. */
function canvasPoint(e: { clientX: number; clientY: number }) {
  if (useWorkspace.getState().phase.kind !== 'open') return null;
  const library = document.querySelector('.library')?.getBoundingClientRect();
  if (library && e.clientX >= library.left && e.clientX < library.right && e.clientY >= library.top) return null;
  const stage = document.querySelector('.stage')?.getBoundingClientRect();
  return stage ? screenToWorld(useView.getState(), { x: e.clientX - stage.left, y: e.clientY - stage.top }) : null;
}

/** Accepts files dropped anywhere in the window, and papers dragged from the library onto the canvas. */
function useFileDrop(): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setOver(true); } };
    const leave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setOver(false); } };
    const paperOver = (e: DragEvent) => !!e.dataTransfer?.types.includes(PAPER_MIME) && !!(e.target as Element).closest?.('.stage');
    const move = (e: DragEvent) => { if (hasFiles(e) || paperOver(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (paperOver(e)) {
        e.preventDefault();
        const id = e.dataTransfer!.getData(PAPER_MIME);
        const paper = useLibrary.getState().papers.find((p) => p.id === id);
        const at = canvasPoint(e);
        if (paper && at) void addFromLibrary(paper, at);
        return;
      }
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0; setOver(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length) return;
      const spot = canvasPoint(e);
      if (spot) void addFiles(files, spot); else void importAndOpen(files);
    };
    window.addEventListener('dragenter', enter); window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', move); window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', move); window.removeEventListener('drop', drop);
    };
  }, []);
  return over;
}
