import { load } from './load';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { Paper } from '../model/types';
import { assets, files } from '../db/repository';
import { addFromLibrary } from '../canvas/addToCanvas';
import { capital, groupsOf, namePages } from '../store/documents';
import { useUi, type Dialog } from '../store/ui';
import { useLibrary } from '../store/library';
import { onCanvas, removedPages, useWorkspace } from '../store/workspace';
import { shell } from '../platform/shell';
import { SHORTCUTS } from './keyboard';
import { copyText, download, safeName } from './clipboard';

const close = () => useUi.getState().show(null);

/** The browser's own dialog element gives focus trapping, Escape and a backdrop. */
function Modal({ title, children, wide = false }: { title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) { el.showModal?.(); el.querySelector<HTMLInputElement>('form .field')?.focus(); }
    return () => el?.close?.();
  }, []);
  return (
    <dialog ref={ref} className={wide ? 'is-wide' : ''} aria-label={title} onCancel={(e) => { e.preventDefault(); close(); }} onPointerDown={(e) => { if (e.target === ref.current) close(); }}>
      <div className="dialog-inner">
        <header><h2>{title}</h2><button className="icon" aria-label="Close" onClick={close}><X /></button></header>
        {children}
      </div>
    </dialog>
  );
}

export function Dialogs() {
  const dialog = useUi((s) => s.dialog);
  if (!dialog) return null;
  switch (dialog.kind) {
    case 'confirm': return <Confirm key={dialog.title} {...dialog} />;
    case 'prompt': return <Prompt key={dialog.title} {...dialog} />;
    case 'shortcuts': return <Shortcuts />;
    case 'export': return <ExportDialog />;
    case 'add-paper': return <AddPaperDialog />;
    case 'backup': return <BackupDialog />;
    case 'details': return <DetailsLoader id={dialog.paperId} />;
  }
}

function Confirm({ title, body, action, danger, run }: Extract<Dialog, { kind: 'confirm' }>) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title}>
      <p>{body}</p>
      <footer>
        <button className="button" onClick={close}>Cancel</button>
        <button className={`button ${danger ? 'button-danger' : 'button-primary'}`} disabled={busy} onClick={async () => { setBusy(true); try { await run(); } catch (e) { console.error(e); } close(); }}>{action}</button>
      </footer>
    </Modal>
  );
}

function Prompt({ title, label, value, action, run }: Extract<Dialog, { kind: 'prompt' }>) {
  const [text, setText] = useState(value);
  return (
    <Modal title={title}>
      <form onSubmit={async (e) => { e.preventDefault(); const name = text.trim(); if (!name) return; close(); try { await run(name); } catch (error) { console.error(error); } }}>
        <label className="stack">{label}<input className="field" value={text} maxLength={120} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} /></label>
        <footer><button type="button" className="button" onClick={close}>Cancel</button><button className="button button-primary" disabled={!text.trim()}>{action}</button></footer>
      </form>
    </Modal>
  );
}

const Shortcuts = () => (
  <Modal title="Keyboard shortcuts" wide>
    <div className="shortcuts">
      {SHORTCUTS.map((g) => (
        <section key={g.group}><h3>{g.group}</h3><dl>{g.keys.map(([k, what]) => <div key={k + what}><dt>{k.split('  ').map((x) => <kbd key={x}>{x}</kbd>)}</dt><dd>{what}</dd></div>)}</dl></section>
      ))}
    </div>
    <p className="quiet">On a Mac, use Cmd in place of Ctrl.</p>
  </Modal>
);

function ExportDialog() {
  const session = useWorkspace((s) => s.session);
  const count = useWorkspace((s) => s.annotations.size);
  const [style, setStyle] = useState<'editable' | 'flat'>('editable');
  const [margins, setMargins] = useState(true);
  const removed = useWorkspace(removedPages);
  const [without, setWithout] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!session) return null;
  const paper = useLibrary.getState().papers.find((p) => p.id === session.paper.id) ?? session.paper;

  const added = session.workspace.added ?? [];
  const leaveOut = without ? removed : [];
  const written = () => {
    const { annotations } = useWorkspace.getState();
    const order = groupsOf(paper, { removedPages: [...leaveOut], added: session.workspace.added ?? [] }, 'continuous', 0).flatMap((g) => g.order);
    return [...annotations.values()].filter((a) => onCanvas(a, order));
  };

  const makePdf = async () => {
    setBusy(true); setError('');
    try {
      const data = await files.get(paper.id);
      if (!data) throw new Error('This paper’s file is missing from storage.');
      const annotations = written();
      const file = async (id: string, name: string) => {
        const found = await assets.get(id);
        if (!found) throw new Error(`The file of ${name} is missing from storage.`);
        return found;
      };
      const extra = await Promise.all(added.map(async (d) => ({ ...d, data: (await file(d.id, `“${d.title}”`)).data })));
      const pictures = new Map((await Promise.all([...new Set(annotations.flatMap((a) => (a.type === 'image' ? [a.asset] : [])))].map((id) => assets.get(id)))).flatMap((a) => (a ? [[a.id, a] as const] : [])));
      const { exportPdf } = await load(import('../export/pdf'));
      const bytes = await exportPdf({ data, doc: session.source, paper, annotations, added: extra, pictures }, { flatten: style === 'flat', margins, leaveOut });
      await download(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), `${safeName(paper.title)} (annotated).pdf`);
      close();
    } catch (e) {
      console.error(e);
      setError(e instanceof Error ? e.message : 'The PDF could not be made.');
    } finally { setBusy(false); }
  };
  const withMarkdown = (use: (text: string) => unknown) => markdown().then(use, (e: Error) => setError(e.message));
  const markdown = async () => {
    const { exportMarkdown } = await load(import('../export/markdown'));
    return exportMarkdown({ paper, workspace: session.workspace.name, annotations: written(), text: useWorkspace.getState().text, added });
  };

  return (
    <Modal title="Export">
      {removed.length > 0 && (
        <label className="choice"><input type="checkbox" checked={without} onChange={(e) => setWithout(e.target.checked)} /><span>Leave out removed pages<small>{capital(namePages(session.documents, removed))}, with what is written there.</small></span></label>
      )}
      <section className="export">
        <h3>Annotated PDF</h3>
        {added.length > 0 && <p className="quiet">The pages of the PDFs you added follow the paper’s own.</p>}
        <label className="choice"><input type="radio" name="style" checked={style === 'editable'} onChange={() => setStyle('editable')} /><span>Editable annotations<small>Other PDF readers can select, change or hide them.</small></span></label>
        <label className="choice"><input type="radio" name="style" checked={style === 'flat'} onChange={() => setStyle('flat')} /><span>Flattened<small>Annotations become part of the page and look the same everywhere.</small></span></label>
        <label className="choice"><input type="checkbox" checked={margins} onChange={(e) => setMargins(e.target.checked)} /><span>Include notes beside the pages<small>Pages that have them are made wider.</small></span></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button button-primary" disabled={busy} onClick={() => void makePdf()}>{busy ? 'Making the PDF…' : 'Save PDF'}</button>
        {!count && <p className="quiet">There are no annotations yet, so this is a plain copy.</p>}
      </section>
      <section className="export">
        <h3>Notes as Markdown</h3>
        <div className="button-row">
          <button className="button" onClick={() => void withMarkdown(async (text) => { await download(new Blob([text], { type: 'text/markdown' }), `${safeName(paper.title)}.md`); close(); })}>Save .md file</button>
          <button className="button" onClick={() => void withMarkdown((text) => copyText(text, 'Notes copied'))}>Copy</button>
        </div>
      </section>
    </Modal>
  );
}

function AddPaperDialog() {
  const here = useWorkspace((s) => s.session?.paper.id);
  const papers = useLibrary((s) => s.papers);
  const [query, setQuery] = useState('');
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const list = papers.filter((p) => !p.deletedAt && p.id !== here && words.every((w) => `${p.title} ${p.authors.join(' ')}`.toLowerCase().includes(w)));
  return (
    <Modal title="Add a paper from your library">
      <form onSubmit={(e) => e.preventDefault()}>
        <input className="field" type="search" placeholder="Title or author" aria-label="Title or author" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="paper-list">
          {list.map((p) => (
            <button type="button" key={p.id} onClick={() => { close(); void addFromLibrary(p); }}><span>{p.title}</span><small>{p.pages.length} {p.pages.length === 1 ? 'page' : 'pages'}</small></button>
          ))}
          {!list.length && <p className="quiet">{words.length ? 'No paper matches.' : 'There are no other papers in your library.'}</p>}
        </div>
      </form>
    </Modal>
  );
}

function BackupDialog() {
  const [state, setState] = useState<'idle' | 'saving' | 'restoring'>('idle');
  const [error, setError] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const run = async (kind: 'saving' | 'restoring', work: () => Promise<void>) => {
    setState(kind); setError('');
    try { await work(); close(); } catch (e) { console.error(e); setError(e instanceof Error ? e.message : 'That did not work.'); setState('idle'); }
  };
  return (
    <Modal title="Back up or restore">
      <p>{shell() ? `Your papers and notes are stored on this device. Each paper is also kept as ordinary files in ${shell()!.folderName}.` : 'Your papers and notes are stored in this browser, on this device.'} A backup is one file with all of them. Keep one somewhere safe, or restore it on another device to carry on there.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="footer-split">
        <button className="button" disabled={state !== 'idle'} onClick={() => field.current?.click()}>{state === 'restoring' ? 'Restoring…' : 'Restore a backup'}</button>
        <button className="button button-primary" disabled={state !== 'idle'} onClick={() => void run('saving', async () => {
          await useWorkspace.getState().flushAll();
          const { makeBackup } = await load(import('../export/backup'));
          await download(await makeBackup(), `marginalia-backup-${new Date().toISOString().slice(0, 10)}.zip`);
        })}>{state === 'saving' ? 'Packing…' : 'Save a backup'}</button>
      </footer>
      <p className="quiet">Restoring only adds. Nothing already here is removed.</p>
      <input ref={field} type="file" accept=".zip,application/zip" hidden onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void run('restoring', async () => {
          const { restoreBackup } = await load(import('../export/backup'));
          await useWorkspace.getState().goHome();
          const r = await restoreBackup(file);
          await useLibrary.getState().load();
          useUi.getState().toast(`Restored ${r.papers} ${r.papers === 1 ? 'paper' : 'papers'} and ${r.annotations} ${r.annotations === 1 ? 'annotation' : 'annotations'}.`);
        });
      }} />
    </Modal>
  );
}

function DetailsLoader({ id }: { id: string }) {
  const paper = useLibrary((s) => s.papers.find((p) => p.id === id));
  return paper ? <Details key={id} paper={paper} /> : null;
}

function Details({ paper }: { paper: Paper }) {
  const { folders, collections, patch } = useLibrary();
  const [form, setForm] = useState({
    title: paper.title, authors: paper.authors.join(', '), year: paper.year ? String(paper.year) : '', doi: paper.doi, source: paper.source,
    keywords: paper.keywords.join(', '), folderId: paper.folderId ?? '', collectionIds: paper.collectionIds,
  });
  const set = (p: Partial<typeof form>) => setForm({ ...form, ...p });
  const list = (s: string) => s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
  const year = form.year.trim() ? Number(form.year) : null;
  const badYear = year !== null && !(Number.isInteger(year) && year > 1500 && year < 2200);
  return (
    <Modal title="Paper details">
      <form onSubmit={(e) => {
        e.preventDefault();
        if (badYear || !form.title.trim()) return;
        close();
        void patch(paper.id, {
          title: form.title.trim(), authors: list(form.authors), year, source: form.source.trim(), keywords: list(form.keywords),
          doi: form.doi.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, ''), folderId: form.folderId || null, collectionIds: form.collectionIds,
        }).catch(() => {});
      }}>
        <label className="stack">Title<textarea className="field" rows={2} value={form.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <label className="stack">Authors, separated by commas<input className="field" value={form.authors} onChange={(e) => set({ authors: e.target.value })} /></label>
        <div className="columns">
          <label className="stack">Year<input className="field" inputMode="numeric" value={form.year} aria-invalid={badYear} onChange={(e) => set({ year: e.target.value })} /></label>
          <label className="stack">DOI<input className="field" value={form.doi} onChange={(e) => set({ doi: e.target.value })} /></label>
        </div>
        <label className="stack">Source, such as a venue, link or arXiv number<input className="field" value={form.source} onChange={(e) => set({ source: e.target.value })} /></label>
        <label className="stack">Keywords, separated by commas<input className="field" value={form.keywords} onChange={(e) => set({ keywords: e.target.value })} /></label>
        <label className="stack">Folder
          <select className="field" value={form.folderId} onChange={(e) => set({ folderId: e.target.value })}>
            <option value="">None</option>{folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        {collections.length > 0 && (
          <fieldset><legend>Collections</legend>
            {collections.map((c) => <label key={c.id} className="check"><input type="checkbox" checked={form.collectionIds.includes(c.id)} onChange={(e) => set({ collectionIds: e.target.checked ? [...form.collectionIds, c.id] : form.collectionIds.filter((x) => x !== c.id) })} />{c.name}</label>)}
          </fieldset>
        )}
        <p className="quiet">{paper.fileName}, {paper.pages.length} pages, {(paper.fileSize / 1_048_576).toFixed(1)} MB</p>
        <footer><button type="button" className="button" onClick={close}>Cancel</button><button className="button button-primary" disabled={badYear || !form.title.trim()}>Save</button></footer>
      </form>
    </Modal>
  );
}

export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast is-${t.tone}`} role={t.tone === 'error' ? 'alert' : 'status'}>
          <span>{t.text}</span>
          {t.action && <button onClick={() => { t.action!.run(); useUi.getState().dismiss(t.id); }}>{t.action.label}</button>}
          <button className="icon" aria-label="Dismiss" onClick={() => useUi.getState().dismiss(t.id)}><X /></button>
        </div>
      ))}
    </div>
  );
}
