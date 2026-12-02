import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CredentialsManager,
  type IdentityCenterApi,
  type ManagerDependencies,
} from './credentials-manager';
import { CredentialsStore } from './credentials-store';
import type { SsoToken } from './identity-center-client';
import { SecretStore, type Encryptor } from './secret-store';
import { StateStore } from './state-store';

const HOUR = 3_600_000;
const ACCOUNT = '111111111111';

class FakeIdentityCenter implements IdentityCenterApi {
  issued = 0;
  sessionValid = true;
  private approve?: (token: SsoToken) => void;

  constructor(private readonly clock: () => number) {}

  registerClient = vi.fn(async () => ({
    clientId: 'cid',
    clientSecret: 'cs',
    expiresAt: this.clock() + 90 * 24 * HOUR,
  }));
  startDeviceAuthorization = vi.fn(async () => ({
    deviceCode: 'device',
    userCode: 'ABCD-EFGH',
    verificationUri: 'https://device.sso.eu-west-1.amazonaws.com/',
    verificationUriComplete: 'https://device.sso.eu-west-1.amazonaws.com/?user_code=ABCD-EFGH',
    expiresAt: this.clock() + 600_000,
    intervalSeconds: 1,
  }));
  waitForDeviceToken = vi.fn(
    () => new Promise<SsoToken>((resolve) => (this.approve = resolve)),
  ) as unknown as IdentityCenterApi['waitForDeviceToken'];
  refreshToken = vi.fn(async () => ({
    accessToken: 'refreshed',
    expiresAt: this.clock() + 8 * HOUR,
    refreshToken: 'r',
  }));
  listAccounts = vi.fn(async () => [
    { accountId: ACCOUNT, accountName: 'Dev Account', emailAddress: 'dev@example.com' },
  ]);
  listAccountRoles = vi.fn(async () => ['ReadOnly', 'Admin']);
  getRoleCredentials = vi.fn(async () => {
    if (!this.sessionValid)
      throw Object.assign(new Error('Session token not found or invalid'), {
        name: 'UnauthorizedException',
      });
    this.issued++;
    return {
      accessKeyId: `ASIA${this.issued}`,
      secretAccessKey: 'secret',
      sessionToken: 'token',
      expiration: new Date(this.clock() + HOUR),
    };
  });
  logout = vi.fn(async () => undefined);

  approveSignIn(): void {
    this.approve?.({
      accessToken: 'access',
      expiresAt: this.clock() + 8 * HOUR,
      refreshToken: 'r',
    });
  }
}

const encryptor: Encryptor = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (text) => Buffer.from(text).reverse(),
  decryptStringAsync: async (buffer) => ({
    result: Buffer.from(buffer).reverse().toString(),
    shouldReEncrypt: false,
  }),
};

describe('CredentialsManager', () => {
  let dir: string;
  let credentialsPath: string;
  let now: number;
  let fake: FakeIdentityCenter;
  let opened: string[];
  let copied: string[];
  let notifications: string[];

  let secrets: SecretStore | undefined;

  const createManager = async (
    extra: Partial<ManagerDependencies> = {},
  ): Promise<CredentialsManager> => {
    await secrets?.whenIdle();
    secrets = await SecretStore.open(path.join(dir, 'sessions.bin'), encryptor);
    return new CredentialsManager({
      credentials: new CredentialsStore(credentialsPath),
      secrets,
      state: new StateStore(path.join(dir, 'state.json')),
      createClient: () => fake,
      openExternal: async (url) => void opened.push(url),
      copyToClipboard: (text) => void copied.push(text),
      notify: (title) => void notifications.push(title),
      appVersion: 'test',
      now: () => now,
      ...extra,
    });
  };

  const readCredentials = (): string =>
    fs.existsSync(credentialsPath) ? fs.readFileSync(credentialsPath, 'utf8') : '';

  async function signedInManager(): Promise<{ manager: CredentialsManager; icId: string }> {
    const manager = await createManager();
    await manager.start();
    const icId = manager.addIdentityCenter({
      label: 'Corp',
      startUrl: 'https://d-1.awsapps.com/start',
      region: 'eu-west-1',
    });
    await manager.signIn(icId);
    fake.approveSignIn();
    await vi.waitFor(() =>
      expect(manager.snapshot().identityCenters[0]?.accountsState).toBe('loaded'),
    );
    return { manager, icId };
  }

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icm-manager-'));
    credentialsPath = path.join(dir, 'aws', 'credentials');
    fs.mkdirSync(path.dirname(credentialsPath));
    fs.writeFileSync(credentialsPath, '[manual]\naws_access_key_id = AKIAMANUAL\n');
    now = Date.parse('2026-06-01T10:00:00Z');
    fake = new FakeIdentityCenter(() => now);
    opened = [];
    copied = [];
    notifications = [];
  });

  afterEach(async () => {
    await secrets?.whenIdle();
    secrets = undefined;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('signs in with the device flow and lists accounts with generated profile names', async () => {
    const { manager } = await signedInManager();
    expect(opened).toEqual(['https://device.sso.eu-west-1.amazonaws.com/?user_code=ABCD-EFGH']);
    const ic = manager.snapshot().identityCenters[0];
    expect(ic?.session.state).toBe('signed-in');
    expect(ic?.accounts[0]?.roles.map((r) => [r.roleName, r.profileName, r.state])).toEqual([
      ['Admin', 'Dev-Account-Admin', 'inactive'],
      ['ReadOnly', 'Dev-Account-ReadOnly', 'inactive'],
    ]);
  });

  it('never exposes secrets in the snapshot', async () => {
    const { manager, icId } = await signedInManager();
    await manager.setProfileEnabled(
      { identityCenterId: icId, accountId: ACCOUNT, roleName: 'Admin' },
      true,
    );
    const json = JSON.stringify(manager.snapshot());
    // Access token, refresh token, client secret and role credentials from the fake.
    for (const secret of ['"access"', '"r"', '"cs"', 'ASIA1', '"secret"', '"token"']) {
      expect(json).not.toContain(secret);
    }
  });

  it('writes and removes credentials when a profile is toggled, keeping manual profiles', async () => {
    const { manager, icId } = await signedInManager();
    const ref = { identityCenterId: icId, accountId: ACCOUNT, roleName: 'ReadOnly' };

    await manager.setProfileEnabled(ref, true);
    expect(readCredentials()).toContain('[Dev-Account-ReadOnly]');
    expect(readCredentials()).toContain('aws_access_key_id = ASIA1');
    expect(manager.snapshot().activeProfileCount).toBe(1);

    await manager.setProfileEnabled(ref, false);
    expect(readCredentials()).toBe('[manual]\naws_access_key_id = AKIAMANUAL\n');
    expect(manager.snapshot().activeProfileCount).toBe(0);
  });

  it('reports a conflict instead of overwriting a manual profile', async () => {
    const { manager, icId } = await signedInManager();
    const ref = { identityCenterId: icId, accountId: ACCOUNT, roleName: 'Admin' };
    manager.renameProfile(ref, 'manual');
    await manager.setProfileEnabled(ref, true);
    const role = manager
      .snapshot()
      .identityCenters[0]?.accounts[0]?.roles.find((r) => r.roleName === 'Admin');
    expect(role?.state).toBe('error');
    expect(role?.error).toMatch(/not managed by this app/);
    expect(readCredentials()).toBe('[manual]\naws_access_key_id = AKIAMANUAL\n');
  });

  it('refreshes credentials before they expire', async () => {
    const { manager, icId } = await signedInManager();
    await manager.setProfileEnabled(
      { identityCenterId: icId, accountId: ACCOUNT, roleName: 'Admin' },
      true,
    );
    now += 55 * 60_000;
    await manager.tick();
    expect(readCredentials()).toContain('aws_access_key_id = ASIA2');
  });

  it('treats a profile deleted by hand as switched off', async () => {
    const { manager, icId } = await signedInManager();
    await manager.setProfileEnabled(
      { identityCenterId: icId, accountId: ACCOUNT, roleName: 'Admin' },
      true,
    );
    fs.writeFileSync(credentialsPath, '[manual]\naws_access_key_id = AKIAMANUAL\n');
    await manager.tick();
    const role = manager
      .snapshot()
      .identityCenters[0]?.accounts[0]?.roles.find((r) => r.roleName === 'Admin');
    expect(role?.enabled).toBe(false);
  });

  it('removes expired credentials when the session can no longer renew them', async () => {
    const { manager, icId } = await signedInManager();
    await manager.setProfileEnabled(
      { identityCenterId: icId, accountId: ACCOUNT, roleName: 'Admin' },
      true,
    );
    fake.sessionValid = false;
    now += 55 * 60_000;
    await manager.tick();
    expect(readCredentials()).toContain('[Dev-Account-Admin]'); // still valid for 5 more minutes
    now += 10 * 60_000;
    await manager.tick();
    expect(readCredentials()).not.toContain('Dev-Account-Admin');
    expect(manager.snapshot().identityCenters[0]?.session.state).toBe('signed-out');
  });

  it('treats a portal 401 without an error type as an ended session and offers to sign in', async () => {
    const { manager, icId } = await signedInManager();
    fake.listAccounts.mockRejectedValueOnce(
      Object.assign(new Error('UnknownError'), {
        name: 'UnknownError',
        $metadata: { httpStatusCode: 401 },
      }),
    );
    await manager.loadAccounts(icId);
    const ic = manager.snapshot().identityCenters[0];
    expect(ic?.session.state).toBe('signed-out');
    expect(ic?.sessionExpired).toBe(true);
    expect(ic?.sessionError).toContain('HTTP 401');
    expect(ic?.accountsState).toBe('loaded');
    expect(ic?.accountsError).toBeUndefined();
    expect(notifications).toEqual(['Corp']);

    await manager.signIn(icId);
    fake.approveSignIn();
    await vi.waitFor(() =>
      expect(manager.snapshot().identityCenters[0]?.session.state).toBe('signed-in'),
    );
    const after = manager.snapshot().identityCenters[0];
    expect(after?.sessionExpired).toBeUndefined();
    expect(after?.sessionError).toBeUndefined();
  });

  it('explains an account loading failure that is not about the session', async () => {
    const { manager, icId } = await signedInManager();
    fake.listAccounts.mockRejectedValueOnce(
      Object.assign(new Error('UnknownError'), {
        name: 'UnknownError',
        $metadata: { httpStatusCode: 503 },
      }),
    );
    await manager.loadAccounts(icId);
    const ic = manager.snapshot().identityCenters[0];
    expect(ic?.session.state).toBe('signed-in');
    expect(ic?.sessionExpired).toBeUndefined();
    expect(ic?.accountsState).toBe('error');
    expect(ic?.accountsError).toBe(
      'IAM Identity Center had an internal problem (HTTP 503). Try again in a moment.',
    );
  });

  it('signing out switches off every profile of that Identity Center', async () => {
    const { manager, icId } = await signedInManager();
    await manager.setProfileEnabled(
      { identityCenterId: icId, accountId: ACCOUNT, roleName: 'Admin' },
      true,
    );
    await manager.signOut(icId);
    expect(fake.logout).toHaveBeenCalledWith('access');
    expect(readCredentials()).not.toContain('Dev-Account-Admin');
    expect(manager.snapshot().identityCenters[0]?.session.state).toBe('signed-out');
  });

  it('clears managed profiles on shutdown when configured to', async () => {
    const { manager, icId } = await signedInManager();
    await manager.setProfileEnabled(
      { identityCenterId: icId, accountId: ACCOUNT, roleName: 'Admin' },
      true,
    );
    manager.shutdown();
    expect(readCredentials()).toBe('[manual]\naws_access_key_id = AKIAMANUAL\n');
  });

  it('keeps profiles across restarts when clear-on-exit is off', async () => {
    const { manager, icId } = await signedInManager();
    manager.updateSettings({ clearOnExit: false });
    await manager.setProfileEnabled(
      { identityCenterId: icId, accountId: ACCOUNT, roleName: 'Admin' },
      true,
    );
    manager.shutdown();
    expect(readCredentials()).toContain('[Dev-Account-Admin]');

    const restarted = await createManager();
    await restarted.start();
    expect(readCredentials()).toContain('aws_access_key_id = ASIA2');
    expect(restarted.snapshot().activeProfileCount).toBe(1);
  });

  it('removes orphaned managed sections on start', async () => {
    const { manager, icId } = await signedInManager();
    manager.updateSettings({ clearOnExit: false });
    await manager.setProfileEnabled(
      { identityCenterId: icId, accountId: ACCOUNT, roleName: 'Admin' },
      true,
    );
    // Simulate a state file that lost track of the profile (e.g. crash between writes).
    fs.writeFileSync(path.join(dir, 'state.json'), '');
    await (await createManager()).start();
    expect(readCredentials()).toBe('[manual]\naws_access_key_id = AKIAMANUAL\n');
  });

  it('explains a start URL that the region does not recognise, without throwing', async () => {
    const manager = await createManager();
    await manager.start();
    const icId = manager.addIdentityCenter({
      label: 'Corp',
      startUrl: 'https://d-1.awsapps.com/start',
      region: 'us-east-1',
    });
    fake.startDeviceAuthorization.mockRejectedValueOnce(
      Object.assign(new Error(''), { name: 'InvalidRequestException', $metadata: {} }),
    );
    await manager.signIn(icId);
    const ic = manager.snapshot().identityCenters[0];
    expect(ic?.session.state).toBe('signed-out');
    expect(ic?.sessionErrorInConfiguration).toBe(true);
    expect(ic?.sessionError).toMatch(
      /IAM Identity Center in us-east-1 did not accept the access portal URL https:\/\/d-1\.awsapps\.com\/start/,
    );
  });

  it('editing only the name keeps the session and the profiles', async () => {
    const { manager, icId } = await signedInManager();
    await manager.setProfileEnabled(
      { identityCenterId: icId, accountId: ACCOUNT, roleName: 'Admin' },
      true,
    );
    await manager.updateIdentityCenter(icId, {
      label: 'Renamed',
      startUrl: 'https://d-1.awsapps.com/start',
      region: 'eu-west-1',
    });
    const ic = manager.snapshot().identityCenters[0];
    expect(ic?.label).toBe('Renamed');
    expect(ic?.session.state).toBe('signed-in');
    expect(readCredentials()).toContain('[Dev-Account-Admin]');
  });

  it('editing the region signs out, switches profiles off and registers a new client', async () => {
    const { manager, icId } = await signedInManager();
    const ref = { identityCenterId: icId, accountId: ACCOUNT, roleName: 'Admin' };
    await manager.setProfileEnabled(ref, true);
    await manager.updateIdentityCenter(icId, {
      label: 'Corp',
      startUrl: 'https://d-1.awsapps.com/start',
      region: 'eu-central-1',
    });
    const ic = manager.snapshot().identityCenters[0];
    expect(ic?.region).toBe('eu-central-1');
    expect(ic?.session.state).toBe('signed-out');
    expect(ic?.accounts).toEqual([]);
    expect(readCredentials()).not.toContain('Dev-Account-Admin');

    await manager.signIn(icId);
    expect(fake.registerClient).toHaveBeenCalledTimes(2);
  });

  it('refuses to edit an Identity Center into a duplicate of another one', async () => {
    const { manager, icId } = await signedInManager();
    manager.addIdentityCenter({
      label: 'Other',
      startUrl: 'https://d-2.awsapps.com/start',
      region: 'eu-west-1',
    });
    await expect(
      manager.updateIdentityCenter(icId, {
        label: 'Corp',
        startUrl: 'https://d-2.awsapps.com/start',
        region: 'eu-west-1',
      }),
    ).rejects.toThrow(/already configured/);
  });

  it('copies the profile name of a role to the clipboard', async () => {
    const { manager, icId } = await signedInManager();
    const ref = { identityCenterId: icId, accountId: ACCOUNT, roleName: 'ReadOnly' };
    expect(manager.copyProfileName(ref)).toBe('Dev-Account-ReadOnly');
    manager.renameProfile(ref, 'claude-dev');
    manager.copyProfileName(ref);
    expect(copied).toEqual(['Dev-Account-ReadOnly', 'claude-dev']);
  });

  describe('update notice', () => {
    const release = (version: string) => ({
      version,
      url: `https://github.com/remagdoku/identity-center-creds-manager/releases/tag/v${version}`,
    });

    it('shows a newer release and opens its page', async () => {
      const manager = await createManager({
        appVersion: '0.1.1',
        fetchLatestRelease: async () => release('0.2.0'),
      });
      await manager.checkForUpdates();
      expect(manager.snapshot().availableUpdate).toEqual(release('0.2.0'));
      // The first check happens while the window is open, so no OS notification.
      expect(notifications).toEqual([]);

      await manager.openReleasePage();
      expect(opened).toEqual([release('0.2.0').url]);
    });

    it('notifies when a later check finds a new release', async () => {
      let latest = release('0.1.1');
      const manager = await createManager({
        appVersion: '0.1.1',
        fetchLatestRelease: async () => latest,
      });
      await manager.checkForUpdates();
      expect(manager.snapshot().availableUpdate).toBeUndefined();

      latest = release('0.2.0');
      now += 6 * HOUR;
      await manager.checkForUpdates();
      expect(notifications).toEqual(['Update available']);
    });

    it('stops checking and hides the notice when turned off', async () => {
      const fetchLatestRelease = vi.fn(async () => release('0.2.0'));
      const manager = await createManager({ appVersion: '0.1.1', fetchLatestRelease });
      await manager.checkForUpdates();

      manager.updateSettings({ checkForUpdates: false });
      expect(manager.snapshot().availableUpdate).toBeUndefined();
      now += 24 * HOUR;
      await manager.checkForUpdates();
      expect(fetchLatestRelease).toHaveBeenCalledTimes(1);

      manager.updateSettings({ checkForUpdates: true });
      await vi.waitFor(() => expect(manager.snapshot().availableUpdate?.version).toBe('0.2.0'));
      expect(fetchLatestRelease).toHaveBeenCalledTimes(2);
    });
  });
});
