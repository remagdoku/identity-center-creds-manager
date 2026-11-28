import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CredentialsStore, resolveCredentialsFilePath } from './credentials-store';
import { ProfileConflictError, type ManagedProfile } from './credentials-file';

const profile = (profileName: string): ManagedProfile => ({
  profileName,
  accountId: '111122223333',
  roleName: 'Admin',
  accessKeyId: 'ASIA',
  secretAccessKey: 'secret',
  sessionToken: 'token',
  expiration: new Date('2030-01-01T00:00:00Z'),
});

describe('CredentialsStore', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icm-test-'));
    file = path.join(dir, 'nested', 'credentials');
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('creates the file and its directory when missing', () => {
    const store = new CredentialsStore(file);
    store.writeProfile(profile('a'));
    expect(fs.readFileSync(file, 'utf8')).toContain('[a]');
    expect(store.listManagedProfileNames()).toEqual(['a']);
    if (process.platform !== 'win32') {
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    }
  });

  it('preserves edits made by hand between operations', () => {
    const store = new CredentialsStore(file);
    store.writeProfile(profile('a'));
    fs.appendFileSync(file, '\n[manual]\naws_access_key_id = X\n');
    store.writeProfile(profile('b'));
    expect(store.listSections().map((s) => s.name)).toEqual(['a', 'manual', 'b']);
    expect(store.removeAllManaged()).toEqual(['a', 'b']);
    expect(store.listSections()).toEqual([{ name: 'manual', managed: false }]);
  });

  it('refuses to overwrite manual profiles', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '[a]\naws_access_key_id = X\n');
    const store = new CredentialsStore(file);
    expect(() => store.writeProfile(profile('a'))).toThrow(ProfileConflictError);
    expect(fs.readFileSync(file, 'utf8')).toBe('[a]\naws_access_key_id = X\n');
  });

  it('removes only the requested managed profiles and leaves no temp files', () => {
    const store = new CredentialsStore(file);
    store.writeProfile(profile('a'));
    store.writeProfile(profile('b'));
    expect(store.removeProfiles(['a', 'unknown'])).toEqual(['a']);
    expect(store.listManagedProfileNames()).toEqual(['b']);
    expect(fs.readdirSync(path.dirname(file))).toEqual(['credentials']);
  });
});

describe('resolveCredentialsFilePath', () => {
  it('defaults to ~/.aws/credentials', () => {
    expect(resolveCredentialsFilePath({}, '/home/me')).toBe(
      path.join('/home/me', '.aws', 'credentials'),
    );
  });

  it('honours AWS_SHARED_CREDENTIALS_FILE including ~ expansion', () => {
    expect(resolveCredentialsFilePath({ AWS_SHARED_CREDENTIALS_FILE: '~/creds' }, '/home/me')).toBe(
      path.resolve(path.join('/home/me', 'creds')),
    );
  });
});
