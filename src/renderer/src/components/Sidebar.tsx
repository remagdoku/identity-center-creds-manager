import type { IdentityCenterView } from '../../../shared/types';

interface SidebarProps {
  identityCenters: IdentityCenterView[];
  selectedId: string | undefined;
  onSelect(id: string): void;
  onAdd(): void;
}

const SESSION_LABEL: Record<IdentityCenterView['session']['state'], string> = {
  'signed-in': 'Signed in',
  'signed-out': 'Signed out',
  expired: 'Session expired',
  pending: 'Waiting for approval',
};

export function Sidebar({ identityCenters, selectedId, onSelect, onAdd }: SidebarProps) {
  return (
    <nav className="sidebar" aria-label="Identity Centers">
      <div className="sidebar-title">Identity Centers</div>
      <ul>
        {identityCenters.map((ic) => {
          const active = ic.accounts
            .flatMap((a) => a.roles)
            .filter((r) => r.state === 'active').length;
          return (
            <li key={ic.id}>
              <button
                className={`sidebar-item ${ic.id === selectedId ? 'selected' : ''}`}
                aria-current={ic.id === selectedId}
                onClick={() => onSelect(ic.id)}
              >
                <span
                  className={`session-dot session-${ic.session.state}`}
                  title={SESSION_LABEL[ic.session.state]}
                />
                <span className="sidebar-label">{ic.label}</span>
                {active > 0 && <span className="badge">{active}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <button className="button ghost add" onClick={onAdd}>
        + Add Identity Center
      </button>
    </nav>
  );
}
