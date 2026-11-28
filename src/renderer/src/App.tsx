import { useState } from 'react';
import { IdentityCenterDialog } from './components/IdentityCenterDialog';
import { IdentityCenterPanel } from './components/IdentityCenterPanel';
import { SettingsDialog } from './components/SettingsDialog';
import { Sidebar } from './components/Sidebar';
import { UpdateBanner } from './components/UpdateBanner';
import { useSnapshot } from './hooks';
import { NotificationProvider, useNotifier } from './notifications';

export function App() {
  return (
    <NotificationProvider>
      <Shell />
    </NotificationProvider>
  );
}

function Shell() {
  const snapshot = useSnapshot();
  const notifier = useNotifier();
  const [selectedId, setSelectedId] = useState<string>();
  const [dialog, setDialog] = useState<'add' | 'edit' | 'settings'>();

  if (!snapshot) return <div className="loading">Loading…</div>;

  const selected =
    snapshot.identityCenters.find((ic) => ic.id === selectedId) ?? snapshot.identityCenters[0];
  const active = snapshot.activeProfileCount;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">Identity Center Creds Manager</div>
        <div
          className={`exposure ${active > 0 ? 'exposure-on' : ''}`}
          title={snapshot.credentialsFilePath}
        >
          <span className="dot" />
          {active > 0
            ? `${active} profile${active === 1 ? '' : 's'} in credentials file`
            : 'No credentials exposed'}
        </div>
        <div className="topbar-actions">
          <button
            className="button danger"
            disabled={active === 0}
            onClick={() => void notifier.run(window.api.disableAllProfiles())}
          >
            Switch off all
          </button>
          <button className="button ghost" onClick={() => setDialog('settings')}>
            Settings
          </button>
        </div>
      </header>

      {snapshot.availableUpdate && <UpdateBanner update={snapshot.availableUpdate} />}

      <div className="layout">
        <Sidebar
          identityCenters={snapshot.identityCenters}
          selectedId={selected?.id}
          onSelect={setSelectedId}
          onAdd={() => setDialog('add')}
        />
        <main className="content">
          {selected ? (
            <IdentityCenterPanel key={selected.id} ic={selected} onEdit={() => setDialog('edit')} />
          ) : (
            <EmptyState onAdd={() => setDialog('add')} />
          )}
        </main>
      </div>

      <footer className="statusbar">
        <span>
          Credentials file: <code>{snapshot.credentialsFilePath}</code>
        </span>
        {!snapshot.secureStorageAvailable && (
          <span className="warning">
            OS keychain unavailable: sign-ins are kept in memory only.
          </span>
        )}
        <span className="version">
          v{snapshot.appVersion}
          {snapshot.availableUpdate && (
            <>
              {' · '}
              <button
                className="inline-link"
                onClick={() => void notifier.run(window.api.openReleasePage())}
              >
                v{snapshot.availableUpdate.version} available
              </button>
            </>
          )}
        </span>
      </footer>

      {(dialog === 'add' || (dialog === 'edit' && selected)) && (
        <IdentityCenterDialog
          {...(dialog === 'edit' && selected && { ic: selected })}
          onClose={() => setDialog(undefined)}
          onSaved={(id) => {
            setSelectedId(id);
            setDialog(undefined);
          }}
        />
      )}
      {dialog === 'settings' && (
        <SettingsDialog
          settings={snapshot.settings}
          credentialsFilePath={snapshot.credentialsFilePath}
          onClose={() => setDialog(undefined)}
        />
      )}
    </div>
  );
}

function EmptyState({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="empty">
      <h1>Control which AWS credentials your tools can see</h1>
      <p>
        Connect an AWS IAM Identity Center, then switch individual permission sets on and off.
        Switched-on profiles are written to your shared credentials file (and refreshed
        automatically); switched-off profiles are removed from it. Profiles you maintain by hand are
        never touched.
      </p>
      <button className="button primary" onClick={onAdd}>
        Add Identity Center
      </button>
    </div>
  );
}
