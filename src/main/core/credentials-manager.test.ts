import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CredentialsManager, type IdentityCenterApi } from './credentials-manager';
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

  let secrets: SecretStore | undefined;

  const createManager = async (): Promise<CredentialsManager> => {
    await secrets?.whenIdle();
    secrets = await SecretStore.open(path.join(dir, 'sessions.bin'), encryptor);
    return new CredentialsManager({
      credentials: new CredentialsStore(credentialsPath),
      secrets,
      state: new StateStore(path.join(dir, 'state.json')),
      createClient: () => fake,
      openExternal: async (url) => void opened.push(url),
      copyToClipboard: () => undefined,
      notify: () => undefined,
      appVersion: 'test',
      now: () => now,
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
});
