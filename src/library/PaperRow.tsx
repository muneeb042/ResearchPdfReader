import { FileText, MoreHorizontal } from 'lucide-react';
import type { Paper } from '../model/types';
import { progress, useLibrary } from '../store/library';
import { useWorkspace } from '../store/workspace';
import { isNarrow, useUi } from '../store/ui';
import { Menu } from '../ui/Menu';
import { PAPER_MIME } from './LibrarySidebar';

export const authorLine = (p: Paper) => (p.authors.length > 3 ? `${p.authors.slice(0, 2).join(', ')} and ${p.authors.length - 2} others` : p.authors.join(', '));

export function openedText(time: number | null): string {
  if (!time) return 'Not opened yet';
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function PaperMenu({ paper }: { paper: Paper }) {
  const s = useLibrary();
  const { show, toast } = useUi.getState();
  const label = `Options for ${paper.title}`;
  if (paper.deletedAt) return (
    <Menu label={label} button={<MoreHorizontal />} align="right" className="icon row-more">
      <button role="menuitem" onClick={() => void s.restore(paper.id)}>Restore</button>
      <button role="menuitem" className="is-danger" onClick={() => show({
        kind: 'confirm', danger: true, title: 'Delete this paper for good?', action: 'Delete paper',
        body: `“${paper.title}” and all its annotations, notes and conversations are erased. This can’t be undone.`, run: () => s.destroy(paper.id),
      })}>Delete for good</button>
    </Menu>
  );
  return (
    <Menu label={label} button={<MoreHorizontal />} align="right" className="icon row-more">
      <button role="menuitem" onClick={() => show({ kind: 'details', paperId: paper.id })}>Edit details, folder and collections</button>
      {paper.status === 'finished'
        ? <button role="menuitem" onClick={() => void s.patch(paper.id, { status: 'reading' })}>Mark as unfinished</button>
        : <button role="menuitem" onClick={() => void s.patch(paper.id, { status: 'finished' })}>Mark as finished</button>}
      <hr />
      <button role="menuitem" className="is-danger" onClick={() => {
        void useWorkspace.getState().closePaper(paper.id).then(() => s.trash(paper.id));
        toast('Moved to the trash.', { action: { label: 'Undo', run: () => void s.restore(paper.id) } });
      }}>Move to trash</button>
    </Menu>
  );
}

export function PaperRow({ paper, compact = false, active = false, hits }: { paper: Paper; compact?: boolean; active?: boolean; hits?: number | undefined }) {
  const done = progress(paper);
  const open = () => {
    if (paper.deletedAt) return;
    void useWorkspace.getState().openPaper(paper.id);
    if (isNarrow()) useUi.getState().toggleLibrary(false);
  };
  const status = paper.status === 'finished' ? 'Finished' : done > 0 ? `${Math.round(done * 100)}% read` : 'Unread';
  return (
    <div
      className={`paper${compact ? ' is-compact' : ''}${active ? ' is-active' : ''}`} draggable={!paper.deletedAt}
      onDragStart={(e) => { e.dataTransfer.setData(PAPER_MIME, paper.id); e.dataTransfer.effectAllowed = 'move'; }}
    >
      <button className="paper-main" disabled={!!paper.deletedAt} onClick={open} title={paper.title}>
        {!compact && (paper.thumbnail ? <img src={paper.thumbnail} alt="" /> : <span className="paper-blank"><FileText /></span>)}
        <span className="paper-text">
          <span className="paper-title">{paper.title}</span>
          <span className="paper-authors">{[authorLine(paper), paper.year].filter(Boolean).join(', ') || paper.fileName}</span>
          {!!hits && <span className="paper-hits">{hits === 99 ? '99+' : hits} {hits === 1 ? 'mention' : 'mentions'} in the text</span>}
        </span>
        {!compact && (
          <>
            <span className="paper-progress"><i><b style={{ width: `${done * 100}%` }} /></i>{status}</span>
            <span className="paper-opened">{openedText(paper.openedAt)}</span>
          </>
        )}
      </button>
      <PaperMenu paper={paper} />
    </div>
  );
}
