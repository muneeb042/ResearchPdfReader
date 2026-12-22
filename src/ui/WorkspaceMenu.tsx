import { Check, ChevronDown, Plus } from 'lucide-react';
import { useWorkspace } from '../store/workspace';
import { useUi } from '../store/ui';
import { Menu } from './Menu';

/** Each paper can hold several workspaces, such as a first read and a review. */
export function WorkspaceMenu() {
  const session = useWorkspace((s) => s.session);
  if (!session) return null;
  const { workspace, workspaces, paper } = session;
  const w = useWorkspace.getState();
  const { show } = useUi.getState();
  return (
    <Menu className="workspace-button" label="Workspaces for this paper" button={<><span>{workspace.name}</span><ChevronDown /></>}>
      {workspaces.map((space) => (
        <button key={space.id} role="menuitem" onClick={() => void w.openPaper(paper.id, space.id)}>
          <span className="menu-tick">{space.id === workspace.id && <Check />}</span>{space.name}
        </button>
      ))}
      <hr />
      <button role="menuitem" onClick={() => show({ kind: 'prompt', title: 'New workspace', label: 'Name', value: `Workspace ${workspaces.length + 1}`, action: 'Create', run: (name) => w.addWorkspace(name) })}>
        <span className="menu-tick"><Plus /></span>New blank workspace
      </button>
      <button role="menuitem" onClick={() => show({ kind: 'prompt', title: 'Rename workspace', label: 'Name', value: workspace.name, action: 'Rename', run: (name) => w.renameWorkspace(name) })}>
        <span className="menu-tick" />Rename
      </button>
      {workspaces.length > 1 && (
        <button role="menuitem" className="is-danger" onClick={() => show({
          kind: 'confirm', title: `Delete “${workspace.name}”?`, danger: true, action: 'Delete workspace',
          body: 'Its annotations, notes and conversation are deleted for good. The paper and its other workspaces stay.', run: () => w.removeWorkspace(),
        })}><span className="menu-tick" />Delete this workspace</button>
      )}
    </Menu>
  );
}
