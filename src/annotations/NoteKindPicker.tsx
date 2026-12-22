import type { NoteAnnotation, NoteKind } from '../model/types';
import { NOTE_KINDS, noteKind } from '../model/types';
import { useTools } from '../store/tools';
import { useWorkspace } from '../store/workspace';

export function setNoteKind(item: NoteAnnotation, kind: NoteKind) {
  const current = useWorkspace.getState().annotations.get(item.id);
  if (current?.type !== 'note') return;
  useWorkspace.getState().commit([{ ...current, kind, color: noteKind(kind).color }]);
  useTools.getState().setStyle('note', { kind });
}

export const NoteKindPicker = ({ item }: { item: NoteAnnotation }) => (
  <select className="note-kind note-kind-select" value={item.kind} aria-label="Kind of note" onChange={(e) => setNoteKind(item, e.target.value as NoteKind)}>
    {NOTE_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
  </select>
);
