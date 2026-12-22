import { X } from 'lucide-react';
import { useUi, type SideTab } from '../store/ui';
import { useWorkspace } from '../store/workspace';
import { AssistantPanel } from '../ai/AssistantPanel';
import { NotesPanel } from '../annotations/NotesPanel';
import { OutlinePanel } from '../pdf/OutlinePanel';
import { Inspector } from '../annotations/Inspector';

const TABS: { tab: SideTab; label: string }[] = [{ tab: 'assistant', label: 'Assistant' }, { tab: 'notes', label: 'Notes' }, { tab: 'outline', label: 'Outline' }];

export function SidePanel() {
  const tab = useUi((s) => s.sideTab);
  const selected = useWorkspace((s) => s.selection.size > 0);
  return (
    <aside className="side" aria-label="Side panel">
      <div className="side-tabs" role="tablist">
        {TABS.map((t) => <button key={t.tab} role="tab" aria-selected={tab === t.tab} onClick={() => useUi.getState().openSide(t.tab)}>{t.label}</button>)}
        <button className="icon only-narrow" aria-label="Close side panel" onClick={() => useUi.getState().toggleSide(false)}><X /></button>
      </div>
      {selected && <Inspector />}
      <div className="side-body" role="tabpanel">
        {tab === 'assistant' ? <AssistantPanel /> : tab === 'notes' ? <NotesPanel /> : <OutlinePanel />}
      </div>
    </aside>
  );
}
