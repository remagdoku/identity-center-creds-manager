import { useMemo, useState } from 'react';
import type { AccountView, IdentityCenterView } from '../../../shared/types';
import { formatTime } from '../format';
import { useNotifier } from '../notifications';
import { AccountCard } from './AccountCard';
import { SignInCard } from './SignInCard';

export function IdentityCenterPanel({ ic }: { ic: IdentityCenterView }) {
  const notifier = useNotifier();
  const [filter, setFilter] = useState('');
  const [onlyEnabled, setOnlyEnabled] = useState(false);
  const accounts = useFilteredAccounts(ic.accounts, filter, onlyEnabled);
  const session = ic.session;
  const signedIn = session.state === 'signed-in';

  const [labelDraft, setLabelDraft] = useState<string>();

  const commitLabel = (): void => {
    const label = labelDraft?.trim();
    setLabelDraft(undefined);
    if (label && label !== ic.label)
      void notifier.run(window.api.renameIdentityCenter(ic.id, label));
  };

  const remove = (): void => {
    const message = `Remove "${ic.label}"? Its profiles are removed from the credentials file and you are signed out.`;
    if (window.confirm(message)) void notifier.run(window.api.removeIdentityCenter(ic.id));
  };

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h1 className="panel-title">
            {labelDraft === undefined ? (
              <>
                {ic.label}
                <button className="link-button" onClick={() => setLabelDraft(ic.label)}>
                  Rename
                </button>
              </>
            ) : (
              <input
                className="input"
                autoFocus
                maxLength={64}
                aria-label="Identity Center name"
                value={labelDraft}
                onChange={(event) => setLabelDraft(event.target.value)}
                onBlur={commitLabel}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                  if (event.key === 'Escape') setLabelDraft(undefined);
                }}
              />
            )}
          </h1>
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
          <button className="button ghost danger-text" onClick={remove}>
            Remove
          </button>
        </div>
      </div>

      {session.state === 'pending' && <SignInCard ic={ic} session={session} />}
      {ic.sessionError && <div className="alert error">{ic.sessionError}</div>}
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
          <AccountCard key={account.accountId} identityCenterId={ic.id} account={account} />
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
