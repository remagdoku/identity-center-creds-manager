import { describe, expect, it } from 'vitest';
import { isTrustedExternalUrl } from './trusted-url';
import { RELEASES_PAGE_URL } from './update-check';

const trusted = (url: string): boolean => isTrustedExternalUrl(new URL(url));

describe('isTrustedExternalUrl', () => {
  it('accepts AWS device sign-in pages', () => {
    expect(trusted('https://eu-west-1.signin.aws/platform/login?workflowStateHandle=x')).toBe(true);
    expect(trusted('https://d-1.awsapps.com/start/#/device?user_code=ABCD-EFGH')).toBe(true);
    expect(trusted('https://ssoins-abc.portal.eu-west-1.app.aws/#/device')).toBe(true);
    expect(trusted('https://device.sso.eu-west-1.amazonaws.com/?user_code=ABCD-EFGH')).toBe(true);
  });

  it("accepts this app's releases page", () => {
    expect(trusted(RELEASES_PAGE_URL)).toBe(true);
    expect(trusted(`${RELEASES_PAGE_URL}/tag/v0.2.1`)).toBe(true);
  });

  it('rejects non-https and lookalike hosts', () => {
    expect(trusted('http://eu-west-1.signin.aws/')).toBe(false);
    expect(trusted('https://signin.aws.evil.com/')).toBe(false);
    expect(trusted('https://evilsignin.aws/')).toBe(false);
    expect(trusted('https://example.com/')).toBe(false);
    expect(trusted(`${RELEASES_PAGE_URL}-evil`)).toBe(false);
  });
});
