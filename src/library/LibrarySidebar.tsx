import { Clock, Files, Folder as FolderIcon, FolderPlus, HardDriveDownload, Hourglass, MoreHorizontal, Plus, Search, Tag, Trash2, X } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import type { Folder, Id } from '../model/types';
import { isUnfinished, selectPapers, useLibrary, type LibraryView } from '../store/library';
import { useWorkspace } from '../store/workspace';
import { isNarrow, useUi } from '../store/ui';
import { Menu } from '../ui/Menu';
import { PaperRow } from './PaperRow';

export const PAPER_MIME = 'application/x-paper-id';

export async function importAndOpen(files: File[]) {
  const added = await useLibrary.getState().importFiles(files);
  const first = added[0];
  if (first) {
    await useWorkspace.getState().openPaper(first.id);
    if (isNarrow()) useUi.getState().toggleLibrary(false);
  }
}

export function ImportButton({ className = 'button button-primary', children }: { className?: string; children?: ReactNode }) {
  const field = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button className={className} disabled={busy} onClick={() => field.current?.click()}>{children ?? <><Plus />Import PDF</>}</button>
      <input ref={field} type="file" accept="application/pdf,.pdf" multiple hidden data-testid="import" onChange={(e) => {
        const files = [...(e.target.files ?? [])];
        e.target.value = '';
        if (!files.length) return;
        setBusy(true);
        void importAndOpen(files).finally(() => setBusy(false));
      }} />
    </>
  );
}

function NavItem({ view, icon, label, count, onDropPaper, menu, depth = 0 }: {
  view: LibraryView; icon: ReactNode; label: string; count?: number; onDropPaper?(id: Id): void; menu?: ReactNode; depth?: number;
}) {
  const current = useLibrary((s) => s.view);
  const searching = useLibrary((s) => s.query.trim() !== '');
  const [over, setOver] = useState(false);
  const active = !searching && current.kind === view.kind && ('id' in current ? current.id : '') === ('id' in view ? view.id : '');
  return (
    <div
      className={`nav-item${active ? ' is-active' : ''}${over ? ' is-over' : ''}`} style={{ paddingLeft: 8 + depth * 14 }}
      onDragOver={(e) => { if (onDropPaper && e.dataTransfer.types.includes(PAPER_MIME)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { setOver(false); const id = e.dataTransfer.getData(PAPER_MIME); if (id && onDropPaper) { e.preventDefault(); e.stopPropagation(); onDropPaper(id); } }}
    >
      <button aria-current={active ? 'true' : undefined} onClick={() => { useLibrary.getState().setQuery(''); useLibrary.getState().setView(view); }}>
        {icon}<span>{label}</span>{!!count && <em>{count}</em>}
      </button>
      {menu}
    </div>
  );
}

export function LibrarySidebar() {
  const s = useLibrary();
  const openId = useWorkspace((w) => w.session?.paper.id);
  const home = useWorkspace((w) => w.phase.kind === 'empty');
  const { show } = useUi.getState();
  const live = s.papers.filter((p) => !p.deletedAt);
  const list = selectPapers(s);

  const askName = (title: string, action: string, value: string, run: (name: string) => Promise<void>) => show({ kind: 'prompt', title, label: 'Name', value, action, run });

  const renderFolder = (folder: Folder, depth: number): ReactNode => (
    <div key={folder.id}>
      <NavItem
        view={{ kind: 'folder', id: folder.id }} icon={<FolderIcon />} label={folder.name} depth={depth}
        count={live.filter((p) => p.folderId === folder.id).length} onDropPaper={(id) => void s.patch(id, { folderId: folder.id })}
        menu={(
          <Menu label={`Options for ${folder.name}`} button={<MoreHorizontal />} align="right" className="icon nav-more">
            <button role="menuitem" onClick={() => askName('New folder inside', 'Create', '', (n) => s.addFolder(n, folder.id))}>New folder inside</button>
            <button role="menuitem" onClick={() => askName('Rename folder', 'Rename', folder.name, (n) => s.renameFolder(folder, n))}>Rename</button>
            <button role="menuitem" className="is-danger" onClick={() => show({ kind: 'confirm', title: `Remove “${folder.name}”?`, body: 'Its papers and folders move up one level. No paper is deleted.', action: 'Remove folder', run: () => s.removeFolder(folder) })}>Remove</button>
          </Menu>
        )}
      />
      {s.folders.filter((f) => f.parentId === folder.id).sort(byName).map((f) => renderFolder(f, depth + 1))}
    </div>
  );

  return (
    <aside className="library" aria-label="Library">
      <div className="library-head"><strong>Marginalia</strong><button className="icon only-narrow" aria-label="Close library" onClick={() => useUi.getState().toggleLibrary(false)}><X /></button></div>
      <div className="library-actions"><ImportButton /></div>
      <label className="search">
        <Search />
        <input type="search" value={s.query} placeholder="Search papers" aria-label="Search papers by title, author, keyword or text" onChange={(e) => s.setQuery(e.target.value)} />
      </label>
      <div className="library-scroll" data-scroll>
        <nav>
          <NavItem view={{ kind: 'all' }} icon={<Files />} label="All papers" count={live.length} />
          <NavItem view={{ kind: 'recent' }} icon={<Clock />} label="Recent" />
          <NavItem view={{ kind: 'unfinished' }} icon={<Hourglass />} label="Unfinished" count={live.filter(isUnfinished).length} />
          <NavItem view={{ kind: 'trash' }} icon={<Trash2 />} label="Trash" count={s.papers.length - live.length} onDropPaper={(id) => void s.trash(id)} />
        </nav>
        <section>
          <header><h2>Folders</h2><button className="icon" aria-label="New folder" title="New folder" onClick={() => askName('New folder', 'Create', '', (n) => s.addFolder(n, null))}><FolderPlus /></button></header>
          {s.folders.filter((f) => !f.parentId || !s.folders.some((p) => p.id === f.parentId)).sort(byName).map((f) => renderFolder(f, 0))}
        </section>
        <section>
          <header><h2>Collections</h2><button className="icon" aria-label="New collection" title="New collection" onClick={() => askName('New collection', 'Create', '', (n) => s.addCollection(n))}><Plus /></button></header>
          {s.collections.toSorted(byName).map((c) => (
            <NavItem key={c.id} view={{ kind: 'collection', id: c.id }} icon={<Tag />} label={c.name} count={live.filter((p) => p.collectionIds.includes(c.id)).length}
              onDropPaper={(id) => { const p = s.papers.find((x) => x.id === id); if (p && !p.collectionIds.includes(c.id)) void s.patch(id, { collectionIds: [...p.collectionIds, c.id] }); }}
              menu={(
                <Menu label={`Options for ${c.name}`} button={<MoreHorizontal />} align="right" className="icon nav-more">
                  <button role="menuitem" onClick={() => askName('Rename collection', 'Rename', c.name, (n) => s.renameCollection(c, n))}>Rename</button>
                  <button role="menuitem" className="is-danger" onClick={() => show({ kind: 'confirm', title: `Remove “${c.name}”?`, body: 'The papers in it stay in your library.', action: 'Remove collection', run: () => s.removeCollection(c.id) })}>Remove</button>
                </Menu>
              )} />
          ))}
        </section>
        {!home && (
          <section className="library-list" aria-label="Papers">
            <header><h2>{s.query ? 'Results' : viewTitle(s.view, s)}</h2></header>
            {list.map((p) => <PaperRow key={p.id} paper={p} compact active={p.id === openId} hits={s.textHits.get(p.id)} />)}
            {!list.length && <p className="quiet">{s.query ? 'Nothing matches.' : 'No papers here.'}</p>}
          </section>
        )}
      </div>
      <button className="library-foot" onClick={() => show({ kind: 'backup' })}><HardDriveDownload />Back up or restore</button>
    </aside>
  );
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

export function viewTitle(view: LibraryView, s: { folders: { id: Id; name: string }[]; collections: { id: Id; name: string }[] }): string {
  switch (view.kind) {
    case 'recent': return 'Recent';
    case 'unfinished': return 'Unfinished';
    case 'trash': return 'Trash';
    case 'folder': return s.folders.find((f) => f.id === view.id)?.name ?? 'Folder';
    case 'collection': return s.collections.find((c) => c.id === view.id)?.name ?? 'Collection';
    default: return 'All papers';
  }
}

