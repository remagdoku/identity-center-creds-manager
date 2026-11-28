import { useEffect, useState, type KeyboardEvent } from 'react';
import type { AccountView, ProfileRef, RoleView } from '../../../shared/types';
import { formatRemaining, formatTime } from '../format';
import { useNow } from '../hooks';
import { useNotifier } from '../notifications';
import { Toggle } from './Toggle';

interface AccountCardProps {
  identityCenterId: string;
  account: AccountView;
  collapsed: boolean;
  /** Undefined while collapsing is not possible (e.g. while a filter is active). */
  onToggleCollapsed: (() => void) | undefined;
}

export function AccountCard({
  identityCenterId,
  account,
  collapsed,
  onToggleCollapsed,
}: AccountCardProps) {
  const enabled = account.roles.filter((r) => r.enabled).length;
  const total = account.roles.length;
  const rolesId = `roles-${identityCenterId}-${account.accountId}`;

  return (
    <article className={`account ${collapsed ? 'account-collapsed' : ''}`}>
      <header className="account-header">
        <button
          className="account-toggle"
          aria-expanded={!collapsed}
          aria-controls={rolesId}
          disabled={!onToggleCollapsed}
          title={onToggleCollapsed ? undefined : 'Clear the filter to collapse accounts'}
          onClick={onToggleCollapsed}
        >
          <span className="chevron" aria-hidden="true">
            ▸
          </span>
          <span className="account-name">{account.accountName}</span>
          <span className="account-meta">
            <code>{account.accountId}</code>
            {account.emailAddress && <span> · {account.emailAddress}</span>}
          </span>
        </button>
        <span className="account-summary">
          {enabled > 0 && <span className="badge">{enabled} on</span>}
          <span className="muted small">
            {total} permission set{total === 1 ? '' : 's'}
          </span>
        </span>
      </header>
      {!collapsed && (
        <div id={rolesId}>
          {account.rolesError && (
            <div className="alert error small">Could not load roles: {account.rolesError}</div>
          )}
          <ul className="roles">
            {account.roles.map((role) => (
              <RoleRow
                key={role.roleName}
                role={role}
                profileRef={{
                  identityCenterId,
                  accountId: account.accountId,
                  roleName: role.roleName,
                }}
              />
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}

function RoleRow({ role, profileRef }: { role: RoleView; profileRef: ProfileRef }) {
  const notifier = useNotifier();
  const [draft, setDraft] = useState<string>();
  const busy = role.state === 'activating';

  const commitName = async (): Promise<void> => {
    if (draft === undefined) return;
    const name = draft.trim();
    setDraft(undefined);
    if (name && name !== role.profileName)
      await notifier.run(window.api.renameProfile(profileRef, name));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') event.currentTarget.blur();
    if (event.key === 'Escape') setDraft(undefined);
  };

  return (
    <li className={`role ${role.enabled ? 'role-enabled' : ''}`}>
      <Toggle
        checked={role.enabled}
        disabled={busy}
        label={`${role.enabled ? 'Switch off' : 'Switch on'} ${role.roleName}`}
        onChange={(enabled) => void notifier.run(window.api.setProfileEnabled(profileRef, enabled))}
      />
      <div className="role-name">{role.roleName}</div>
      <div className="role-profile">
        {draft !== undefined ? (
          <input
            className="input input-small"
            autoFocus
            value={draft}
            maxLength={128}
            aria-label="Profile name"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => void commitName()}
            onKeyDown={onKeyDown}
          />
        ) : (
          <button
            className="profile-name"
            disabled={role.enabled}
            title={
              role.enabled ? 'Switch the profile off to rename it' : 'Click to rename the profile'
            }
            onClick={() => setDraft(role.profileName)}
          >
            <code>[{role.profileName}]</code>
          </button>
        )}
        {draft === undefined && <CopyButton profileRef={profileRef} name={role.profileName} />}
      </div>
      <RoleStatus role={role} />
    </li>
  );
}

/** Copies the profile name, e.g. to paste it as AWS_PROFILE in an MCP or tool configuration. */
function CopyButton({ profileRef, name }: { profileRef: ProfileRef; name: string }) {
  const notifier = useNotifier();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async (): Promise<void> => {
    const result = await notifier.run(window.api.copyProfileName(profileRef));
    if (result.ok) setCopied(true);
  };

  return (
    <button
      className={`copy-button ${copied ? 'copied' : ''}`}
      title={copied ? 'Copied' : `Copy "${name}"`}
      aria-label={copied ? 'Profile name copied' : `Copy profile name ${name}`}
      onClick={() => void copy()}
    >
      {copied ? '✓' : '⧉'}
    </button>
  );
}

function RoleStatus({ role }: { role: RoleView }) {
  const now = useNow();
  switch (role.state) {
    case 'active':
      return (
        <div
          className={`role-status ${role.error ? 'status-warning' : 'status-active'}`}
          title={role.error}
        >
          {role.expiresAt
            ? `Active until ${formatTime(role.expiresAt)} (${formatRemaining(role.expiresAt, now)})`
            : 'Active'}
        </div>
      );
    case 'activating':
      return <div className="role-status muted">Requesting credentials…</div>;
    case 'waiting-for-sign-in':
      return (
        <div className="role-status status-warning">{role.error ?? 'Waiting for sign-in'}</div>
      );
    case 'error':
      return <div className="role-status status-error">{role.error ?? 'Error'}</div>;
    default:
      return <div className="role-status" />;
  }
}
