import { useMemo, useState } from 'react';
import type { AccountView, IdentityCenterView } from '../../../shared/types';
import { formatTime } from '../format';
import { useCollapsedAccounts } from '../hooks';
import { useNotifier } from '../notifications';
import { AccountCard } from './AccountCard';
import { SignInCard } from './SignInCard';

interface IdentityCenterPanelProps {
  ic: IdentityCenterView;
  onEdit(): void;
}

export function IdentityCenterPanel({ ic, onEdit }: IdentityCenterPanelProps) {
  const notifier = useNotifier();
  const [filter, setFilter] = useState('');
  const [onlyEnabled, setOnlyEnabled] = useState(false);
  const accounts = useFilteredAccounts(ic.accounts, filter, onlyEnabled);
  const collapse = useCollapsedAccounts(ic.id);
  // While filtering, show what matched instead of hiding it inside collapsed accounts.
  const filtering = filter.trim() !== '';
  const allCollapsed =
    !filtering && accounts.length > 0 && accounts.every((a) => collapse.isCollapsed(a.accountId));
  const session = ic.session;
  const signedIn = session.state === 'signed-in';

  const remove = (): void => {
    const message = `Remove "${ic.label}"? Its profiles are removed from the credentials file and you are signed out.`;
    if (window.confirm(message)) void notifier.run(window.api.removeIdentityCenter(ic.id));
  };

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h1 className="panel-title">{ic.label}</h1>
          <div className="panel-subtitle">
            <code>{ic.startUrl}</code> · {ic.region}
          </div>
        </div>
        <div className="panel-actions">
          {signedIn && (
            <>
              <button
                className="button ghost"
                disabled={ic.accountsState === 'loading'}
                onClick={() => void notifier.run(window.api.reloadAccounts(ic.id))}
              >
                Reload accounts
              </button>
              <button
                className="button ghost"
                onClick={() => void notifier.run(window.api.signOut(ic.id))}
              >
                Sign out
              </button>
            </>
          )}
          {(session.state === 'signed-out' || session.state === 'expired') && (
            <button
              className="button primary"
              onClick={() => void notifier.run(window.api.signIn(ic.id))}
            >
              Sign in
            </button>
          )}
          <button className="button ghost" onClick={onEdit}>
            Edit
          </button>
          <button className="button ghost danger-text" onClick={remove}>
            Remove
          </button>
        </div>
      </div>

      {session.state === 'pending' && <SignInCard ic={ic} session={session} />}
      {ic.sessionError && (
        <div className="alert error alert-with-action">
          <span>{ic.sessionError}</span>
          {ic.sessionErrorInConfiguration && (
            <button className="button ghost small" onClick={onEdit}>
              Edit URL and region
            </button>
          )}
        </div>
      )}
      {session.state === 'signed-in' && (
        <div className="session-info">
          Signed in · access token valid until {formatTime(session.expiresAt)}
          {session.canRefresh &&
            ' (renewed automatically while your Identity Center session lasts)'}
        </div>
      )}
      {session.state === 'expired' && (
        <div className="alert warning">Your session expired. Sign in again to manage profiles.</div>
      )}

      {ic.accounts.length > 0 && (
        <div className="filters">
          <input
            type="search"
            className="input"
            placeholder="Filter by account, id, role or profile…"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
          <label className="checkbox">
            <input
              type="checkbox"
              checked={onlyEnabled}
              onChange={(event) => setOnlyEnabled(event.target.checked)}
            />
            Only switched on
          </label>
          <button
            className="button ghost small"
            disabled={filtering}
            title={filtering ? 'Clear the filter to collapse accounts' : undefined}
            onClick={() => collapse.setAll(!allCollapsed)}
          >
            {allCollapsed ? 'Expand all' : 'Collapse all'}
          </button>
        </div>
      )}

      {ic.accountsState === 'loading' && (
        <div className="muted">Loading accounts and permission sets…</div>
      )}
      {ic.accountsState === 'error' && (
        <div className="alert error">Could not load accounts: {ic.accountsError}</div>
      )}
      {session.state === 'signed-out' && ic.accounts.length === 0 && !ic.sessionError && (
        <div className="muted">Sign in to see your accounts and permission sets.</div>
      )}

      <div className="accounts">
        {accounts.map((account) => (
          <AccountCard
            key={account.accountId}
            identityCenterId={ic.id}
            account={account}
            collapsed={!filtering && collapse.isCollapsed(account.accountId)}
            onToggleCollapsed={filtering ? undefined : () => collapse.toggle(account.accountId)}
          />
        ))}
        {ic.accountsState === 'loaded' && accounts.length === 0 && (
          <div className="muted">No accounts match the filter.</div>
        )}
      </div>
    </section>
  );
}

function useFilteredAccounts(
  accounts: AccountView[],
  filter: string,
  onlyEnabled: boolean,
): AccountView[] {
  return useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return accounts
      .map((account) => {
        const accountMatches =
          !needle ||
          account.accountName.toLowerCase().includes(needle) ||
          account.accountId.includes(needle) ||
          account.emailAddress.toLowerCase().includes(needle);
        const roles = account.roles.filter(
          (role) =>
            (!onlyEnabled || role.enabled) &&
            (accountMatches ||
              role.roleName.toLowerCase().includes(needle) ||
              role.profileName.toLowerCase().includes(needle)),
        );
        return { ...account, roles };
      })
      .filter(
        (account) => account.roles.length > 0 || (!onlyEnabled && !needle && account.rolesError),
      );
  }, [accounts, filter, onlyEnabled]);
}
