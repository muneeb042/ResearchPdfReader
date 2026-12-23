import { useLibrary, selectPapers } from '../store/library';
import { useUi } from '../store/ui';
import { ImportButton, viewTitle } from './LibrarySidebar';
import { PaperRow } from './PaperRow';

/** The library, shown in the centre when no paper is open. */
export function LibraryHome() {
  const s = useLibrary();
  const list = selectPapers(s);
  const any = s.papers.some((p) => !p.deletedAt);
  const { show } = useUi.getState();

  if (!s.ready) return <main className="home" aria-busy="true" />;
  if (!any && s.view.kind !== 'trash' && !s.query) return (
    <main className="home home-empty">
      <div className="welcome">
        <svg viewBox="0 0 220 132" aria-hidden="true">
          <rect x="68" y="8" width="84" height="116" rx="2" fill="#fff" stroke="#c4ccd4" />
          <path d="M80 24h60M80 32h44" stroke="#8d98a5" strokeWidth="3" strokeLinecap="round" />
          <path d="M80 48h60M80 55h60M80 62h60M80 69h52M80 83h60M80 90h60M80 97h34" stroke="#d3d9df" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M79 58.5h62" stroke="#ffe066" strokeWidth="13" opacity=".7" />
          <path d="M152 60c14-3 18-12 26-17" stroke="var(--accent)" strokeWidth="1.6" fill="none" strokeLinecap="round" />
          <path d="M180 40c4-7 9-7 8-1s-8 9-3 9 8-8 12-8 0 8 6 6M181 58c6-3 13-3 22-1M182 67c5-2 9-2 13-1" stroke="var(--accent)" strokeWidth="1.8" fill="none" strokeLinecap="round" />
          <path d="M20 86c5-8 9-8 8-1s-7 8-2 8 7-7 11-7M18 104c8-3 18-3 28-1" stroke="#c0392b" strokeWidth="1.8" fill="none" strokeLinecap="round" />
        </svg>
        <h1>Start with a paper</h1>
        <p>Drop a PDF anywhere in this window, or choose one. It opens on an open canvas with room to write on every side.</p>
        <ImportButton />
        <button className="link" onClick={() => show({ kind: 'backup' })}>Restore a backup</button>
      </div>
    </main>
  );
  return (
    <main className="home">
      <div className="home-inner">
        <header className="home-head">
          <h1>{s.query ? `Results for “${s.query}”` : viewTitle(s.view, s)}</h1>
          <span>{list.length} {list.length === 1 ? 'paper' : 'papers'}</span>
        </header>
        {list.length ? (
          <div className="papers">{list.map((p) => <PaperRow key={p.id} paper={p} hits={s.textHits.get(p.id)} />)}</div>
        ) : (
          <p className="quiet home-none">{s.query ? 'No title, author, keyword or text matches.' : EMPTY[s.view.kind]}</p>
        )}
      </div>
    </main>
  );
}

const EMPTY = {
  all: 'No papers yet.',
  recent: 'Papers you open will be listed here.',
  unfinished: 'Nothing half read. Papers you have started show up here.',
  trash: 'The trash is empty.',
  folder: 'This folder is empty. Drag a paper onto it, or import one while it is selected.',
  collection: 'This collection is empty. Drag a paper onto it, or add one from the paper’s menu.',
} as const;
