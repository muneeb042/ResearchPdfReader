import { useRef } from 'react';
import { GripVertical, MoreHorizontal } from 'lucide-react';
import type { Id, Placement, Point } from '../model/types';
import { documents, useWorkspace } from '../store/workspace';
import { useView } from '../store/view';
import { Menu } from '../ui/Menu';

const PLACES: { place: Placement; label: string }[] = [
  { place: 'right', label: 'Put it to the right of the paper' },
  { place: 'left', label: 'Put it to the left of the paper' },
  { place: 'below', label: 'Put it below the paper' },
];

/** Names above the PDFs once there is more than one. An added PDF is moved by dragging its name. */
export function DocumentHeaders() {
  const groups = useWorkspace((s) => s.layout.groups);
  const all = useWorkspace(documents);
  if (all.length < 2) return null;
  return groups.map((g, i) => g.rect && all[i] && (
    <DocumentHeader key={g.id ?? 'paper'} id={g.id} title={all[i].title} x={g.rect.x} y={g.rect.y} width={g.rect.w} by={g.by} />
  ));
}

function DocumentHeader({ id, title, x, y, width, by }: { id: Id | null; title: string; x: number; y: number; width: number; by: Point }) {
  const drag = useRef<{ x: number; y: number; by: Point; last: Point; moved: boolean } | null>(null);
  const style = { left: x, top: y, '--width': width } as React.CSSProperties;
  if (id === null) return <div className="document-name" style={style}><span title={title}>{title}</span></div>;
  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) useWorkspace.getState().moveDocument(id, d.last, true);
  };
  return (
    <div className="document-name is-added" style={style} data-interactive data-document={id}>
      <span
        className="document-grip" title={`${title}. Drag to move this PDF`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, by, last: by, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x, dy = e.clientY - d.y;
          if (!d.moved && Math.hypot(dx, dy) < 4) return;
          d.moved = true;
          const { zoom } = useView.getState();
          d.last = { x: Math.round(d.by.x + dx / zoom), y: Math.round(d.by.y + dy / zoom) };
          useWorkspace.getState().moveDocument(id, d.last, false);
        }}
        onPointerUp={end} onPointerCancel={end}
      ><GripVertical />{title}</span>
      <Menu label={`Options for ${title}`} button={<MoreHorizontal />}>
        {PLACES.map((p) => <button key={p.place} role="menuitem" onClick={() => useWorkspace.getState().placeDocument(id, p.place)}>{p.label}</button>)}
        <hr />
        <button role="menuitem" className="is-danger" onClick={() => useWorkspace.getState().removeDocument(id)}>Remove this PDF from the canvas</button>
      </Menu>
    </div>
  );
}
