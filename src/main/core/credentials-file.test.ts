import { describe, expect, it } from 'vitest';
import {
  MANAGED_MARKER,
  ProfileConflictError,
  isValidProfileName,
  listManagedProfileNames,
  listSections,
  removeAllManagedProfiles,
  removeManagedProfile,
  upsertManagedProfile,
  type ManagedProfile,
} from './credentials-file';

function profile(overrides: Partial<ManagedProfile> = {}): ManagedProfile {
  return {
    profileName: 'dev-readonly',
    accountId: '123456789012',
    roleName: 'ReadOnlyAccess',
    accessKeyId: 'ASIAEXAMPLE',
    secretAccessKey: 'secret/key+value',
    sessionToken: 'token==',
    expiration: new Date('2026-01-01T10:00:00.000Z'),
    ...overrides,
  };
}

const USER_FILE = [
  '# my hand-written credentials',
  '[default]',
  'aws_access_key_id = AKIAUSER',
  'aws_secret_access_key = usersecret',
  '',
  '; production, do not touch',
  '[prod]',
  'aws_access_key_id = AKIAPROD',
  'aws_secret_access_key = prodsecret',
  '',
].join('\n');

describe('upsertManagedProfile', () => {
  it('creates a managed section in an empty file', () => {
    const result = upsertManagedProfile('', profile());
    expect(result).toBe(
      [
        '[dev-readonly]',
        `${MANAGED_MARKER} | account 123456789012 | role ReadOnlyAccess | expires 2026-01-01T10:00:00.000Z`,
        'aws_access_key_id = ASIAEXAMPLE',
        'aws_secret_access_key = secret/key+value',
        'aws_session_token = token==',
        '',
      ].join('\n'),
    );
  });

  it('appends after existing content separated by a blank line, preserving it', () => {
    const result = upsertManagedProfile(USER_FILE, profile());
    expect(result.startsWith(USER_FILE + '\n[dev-readonly]\n')).toBe(true);
  });

  it('replaces an existing managed section in place', () => {
    const first = upsertManagedProfile(USER_FILE, profile());
    const second = upsertManagedProfile(first, profile({ accessKeyId: 'ASIANEW' }));
    expect(second).toContain('aws_access_key_id = ASIANEW');
    expect(second).not.toContain('ASIAEXAMPLE');
    expect(listSections(second).map((s) => s.name)).toEqual(['default', 'prod', 'dev-readonly']);
  });

  it('replaces a managed section in the middle of the file without touching neighbours', () => {
    const middle = [
      '[a]',
      'x = 1',
      '',
      '[dev-readonly]',
      `${MANAGED_MARKER} | old`,
      'aws_access_key_id = OLD',
      'aws_secret_access_key = OLD',
      'aws_session_token = OLD',
      '',
      '# comment about b',
      '[b]',
      'y = 2',
      '',
    ].join('\n');
    const result = upsertManagedProfile(middle, profile());
    expect(result).toContain('aws_session_token = token==\n\n# comment about b\n[b]\ny = 2\n');
    expect(result.startsWith('[a]\nx = 1\n\n[dev-readonly]\n')).toBe(true);
  });

  it('refuses to overwrite a section it does not manage', () => {
    expect(() => upsertManagedProfile(USER_FILE, profile({ profileName: 'prod' }))).toThrow(
      ProfileConflictError,
    );
  });

  it('preserves CRLF line endings and a BOM', () => {
    const crlf = '﻿[default]\r\naws_access_key_id = A\r\n';
    const result = upsertManagedProfile(crlf, profile());
    expect(result.startsWith('﻿[default]\r\naws_access_key_id = A\r\n\r\n[dev-readonly]\r\n')).toBe(
      true,
    );
    expect(result.replace(/\r\n/g, '')).not.toMatch(/\n/);
  });

  it('rejects invalid profile names and multi-line values', () => {
    expect(() => upsertManagedProfile('', profile({ profileName: 'bad]name' }))).toThrow();
    expect(() => upsertManagedProfile('', profile({ profileName: 'with space' }))).toThrow();
    expect(() => upsertManagedProfile('', profile({ sessionToken: 'a\nb' }))).toThrow();
  });

  it('collapses duplicated managed sections into one', () => {
    const once = upsertManagedProfile('', profile());
    const duplicated = once + '\n' + once;
    const result = upsertManagedProfile(duplicated, profile({ accessKeyId: 'ASIANEW' }));
    expect(listSections(result)).toEqual([{ name: 'dev-readonly', managed: true }]);
  });
});

describe('removeManagedProfile', () => {
  it('restores the original file after enable + disable', () => {
    const enabled = upsertManagedProfile(USER_FILE, profile());
    expect(removeManagedProfile(enabled, 'dev-readonly')).toBe(USER_FILE);
  });

  it('restores a file without trailing newline issues', () => {
    const original = '[default]\naws_access_key_id = A\n';
    const enabled = upsertManagedProfile(original, profile());
    expect(removeManagedProfile(enabled, 'dev-readonly')).toBe(original);
  });

  it('never removes unmanaged sections', () => {
    expect(removeManagedProfile(USER_FILE, 'prod')).toBe(USER_FILE);
  });

  it('keeps a user comment that follows the managed section', () => {
    const text = [
      '[dev-readonly]',
      `${MANAGED_MARKER}`,
      'aws_access_key_id = A',
      '',
      '# about prod',
      '[prod]',
      'aws_access_key_id = B',
      '',
    ].join('\n');
    expect(removeManagedProfile(text, 'dev-readonly')).toBe(
      '# about prod\n[prod]\naws_access_key_id = B\n',
    );
  });

  it('returns the same text when the profile is not present', () => {
    expect(removeManagedProfile(USER_FILE, 'missing')).toBe(USER_FILE);
  });
});

describe('removeAllManagedProfiles', () => {
  it('removes every managed section and reports them', () => {
    let text = upsertManagedProfile(USER_FILE, profile({ profileName: 'one' }));
    text = upsertManagedProfile(text, profile({ profileName: 'two' }));
    expect(listManagedProfileNames(text)).toEqual(['one', 'two']);
    const result = removeAllManagedProfiles(text);
    expect(result.removed).toEqual(['one', 'two']);
    expect(result.text).toBe(USER_FILE);
  });
});

describe('isValidProfileName', () => {
  it.each(['dev', 'Prod-Admin', 'acme.prod_ReadOnly', 'a@b+c'])('accepts %s', (name) => {
    expect(isValidProfileName(name)).toBe(true);
  });
  it.each(['', '-dev', 'a b', 'a]b', 'a[b', 'x'.repeat(129), 'a\nb', 'a=b'])(
    'rejects %j',
    (name) => {
      expect(isValidProfileName(name)).toBe(false);
    },
  );
});
