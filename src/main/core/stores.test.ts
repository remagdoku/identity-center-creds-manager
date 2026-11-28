import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SecretStore, type Encryptor } from './secret-store';
import { DEFAULT_SETTINGS, StateStore, parseState } from './state-store';

const IC = {
  id: 'ic-1',
  label: 'Corp',
  startUrl: 'https://d-1.awsapps.com/start',
  region: 'eu-west-1',
};

describe('parseState', () => {
  it('returns defaults for empty input', () => {
    expect(parseState('')).toEqual({
      version: 1,
      identityCenters: [],
      bindings: [],
      settings: DEFAULT_SETTINGS,
    });
  });

  it('drops malformed entries and bindings of unknown identity centers', () => {
    const state = parseState(
      JSON.stringify({
        identityCenters: [IC, { id: 'broken' }],
        bindings: [
          {
            identityCenterId: 'ic-1',
            accountId: '1',
            roleName: 'r',
            profileName: 'ok',
            enabled: true,
          },
          {
            identityCenterId: 'ic-1',
            accountId: '1',
            roleName: 'r',
            profileName: 'bad name]',
            enabled: true,
          },
          {
            identityCenterId: 'gone',
            accountId: '1',
            roleName: 'r',
            profileName: 'orphan',
            enabled: true,
          },
        ],
        settings: { clearOnExit: false, profileNameTemplate: 42 },
      }),
    );
    expect(state.identityCenters).toEqual([IC]);
    expect(state.bindings.map((b) => b.profileName)).toEqual(['ok']);
    expect(state.settings).toEqual({ ...DEFAULT_SETTINGS, clearOnExit: false });
  });
});

describe('file-backed stores', () => {
  let dir: string;
  beforeEach(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icm-stores-'))));
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('round-trips state', () => {
    const store = new StateStore(path.join(dir, 'state.json'));
    const state = store.load();
    state.identityCenters.push(IC);
    store.save(state);
    expect(store.load().identityCenters).toEqual([IC]);
  });

  // Reversible fake "encryption" that is clearly not plain text.
  const xor = (buffer: Buffer): Buffer => Buffer.from(buffer.map((b) => b ^ 0xaa));
  const fakeEncryptor = (available = true, backend?: string): Encryptor => ({
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async (text) => xor(Buffer.from(text, 'utf8')),
    decryptStringAsync: async (buffer) => ({
      result: xor(buffer).toString('utf8'),
      shouldReEncrypt: false,
    }),
    getSelectedStorageBackend: () => backend ?? 'gnome_libsecret',
  });

  it('persists sessions encrypted and reloads them', async () => {
    const file = path.join(dir, 'sessions.bin');
    const store = await SecretStore.open(file, fakeEncryptor());
    store.set('ic-1', { token: { accessToken: 'first', expiresAt: 1 } });
    store.set('ic-1', { token: { accessToken: 'super-secret-token', expiresAt: 1 } });
    await store.whenIdle();
    expect(fs.readFileSync(file).toString('utf8')).not.toContain('super-secret-token');
    const reopened = await SecretStore.open(file, fakeEncryptor());
    expect(reopened.get('ic-1').token?.accessToken).toBe('super-secret-token');
  });

  it('keeps sessions in memory only without OS encryption', async () => {
    const file = path.join(dir, 'sessions.bin');
    const store = await SecretStore.open(file, fakeEncryptor(false));
    store.set('ic-1', { token: { accessToken: 't', expiresAt: 1 } });
    await store.whenIdle();
    expect(store.persistent).toBe(false);
    expect(store.get('ic-1').token?.accessToken).toBe('t');
    expect(fs.existsSync(file)).toBe(false);
  });

  it('refuses the insecure basic_text backend on Linux', async () => {
    const store = await SecretStore.open(
      path.join(dir, 's.bin'),
      fakeEncryptor(true, 'basic_text'),
      'linux',
    );
    expect(store.persistent).toBe(false);
  });

  it('discards a corrupted store instead of failing', async () => {
    const file = path.join(dir, 'sessions.bin');
    fs.writeFileSync(file, 'garbage');
    const store = await SecretStore.open(file, fakeEncryptor());
    expect(store.get('ic-1')).toEqual({});
  });
});
