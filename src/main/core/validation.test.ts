import { describe, expect, it } from 'vitest';
import {
  ValidationError,
  inferRegionFromStartUrl,
  renderProfileName,
  slugify,
  validateIdentityCenterInput,
  validateProfileRef,
  validateSettingsPatch,
  validateStartUrl,
} from './validation';

const IC_ID = '3f2b8c1e-4d5a-4f6b-9c7d-8e9f0a1b2c3d';

describe('validateStartUrl', () => {
  it('accepts classic and new portal URLs', () => {
    expect(validateStartUrl('https://d-1234567890.awsapps.com/start')).toBe(
      'https://d-1234567890.awsapps.com/start',
    );
    expect(validateStartUrl(' https://ssoins-abc.portal.eu-west-1.app.aws ')).toBe(
      'https://ssoins-abc.portal.eu-west-1.app.aws',
    );
  });

  it.each([
    'http://x.awsapps.com/start',
    'not a url',
    'https://user:pw@x.awsapps.com/start',
    'https://eu-west-1.console.aws.amazon.com/singlesignon/home',
    42,
  ])('rejects %j', (value) => {
    expect(() => validateStartUrl(value)).toThrow(ValidationError);
  });
});

describe('inferRegionFromStartUrl', () => {
  it('reads the region from new-style portal hostnames', () => {
    expect(inferRegionFromStartUrl('https://ssoins-abc.portal.eu-west-1.app.aws')).toBe(
      'eu-west-1',
    );
    expect(inferRegionFromStartUrl('https://d-1.awsapps.com/start')).toBeUndefined();
  });
});

describe('validateIdentityCenterInput', () => {
  it('normalises the region and rejects bad input', () => {
    expect(
      validateIdentityCenterInput({
        label: ' Corp ',
        startUrl: 'https://d-1.awsapps.com/start',
        region: 'EU-WEST-1',
      }),
    ).toEqual({ label: 'Corp', startUrl: 'https://d-1.awsapps.com/start', region: 'eu-west-1' });
    expect(() =>
      validateIdentityCenterInput({
        label: '',
        startUrl: 'https://d-1.awsapps.com/start',
        region: 'eu-west-1',
      }),
    ).toThrow(ValidationError);
    expect(() =>
      validateIdentityCenterInput({
        label: 'x',
        startUrl: 'https://d-1.awsapps.com/start',
        region: 'mars',
      }),
    ).toThrow(ValidationError);
  });

  it('rejects a region that contradicts the one in a new-style portal URL', () => {
    expect(() =>
      validateIdentityCenterInput({
        label: 'x',
        startUrl: 'https://ssoins-abc.portal.eu-west-1.app.aws',
        region: 'us-east-1',
      }),
    ).toThrow(/belongs to eu-west-1, but the region is set to us-east-1/);
  });
});

describe('validateProfileRef', () => {
  it('accepts valid references', () => {
    expect(
      validateProfileRef({
        identityCenterId: IC_ID,
        accountId: '123456789012',
        roleName: 'AWSReadOnlyAccess',
      }),
    ).toEqual({
      identityCenterId: IC_ID,
      accountId: '123456789012',
      roleName: 'AWSReadOnlyAccess',
    });
  });

  it('rejects malformed ids and role names', () => {
    expect(() =>
      validateProfileRef({ identityCenterId: IC_ID, accountId: '1234', roleName: 'x' }),
    ).toThrow(ValidationError);
    expect(() =>
      validateProfileRef({ identityCenterId: 'nope', accountId: '123456789012', roleName: 'x' }),
    ).toThrow(ValidationError);
    expect(() =>
      validateProfileRef({ identityCenterId: IC_ID, accountId: '123456789012', roleName: 'a]b' }),
    ).toThrow(ValidationError);
  });
});

describe('profile names', () => {
  it('slugifies account names', () => {
    expect(slugify('Acme Prod (EU) — Ñandú')).toBe('Acme-Prod-EU-Nandu');
    expect(slugify('--weird--')).toBe('weird');
  });

  it('renders templates', () => {
    expect(
      renderProfileName('{ic}-{account}-{role}', {
        ic: 'Corp',
        account: 'Shared Services',
        accountId: '123456789012',
        role: 'AdministratorAccess',
      }),
    ).toBe('Corp-Shared-Services-AdministratorAccess');
  });

  it('validates the update check setting', () => {
    expect(validateSettingsPatch({ checkForUpdates: false })).toEqual({ checkForUpdates: false });
    expect(() => validateSettingsPatch({ checkForUpdates: 'no' })).toThrow(/true or false/);
  });

  it('validates the template in a settings patch', () => {
    expect(validateSettingsPatch({ profileNameTemplate: '{account}_{role}' })).toEqual({
      profileNameTemplate: '{account}_{role}',
    });
    expect(() => validateSettingsPatch({ profileNameTemplate: 'static' })).toThrow(ValidationError);
    expect(() => validateSettingsPatch({ clearOnExit: 'yes' })).toThrow(ValidationError);
  });
});
