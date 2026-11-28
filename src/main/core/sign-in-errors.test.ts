import { describe, expect, it } from 'vitest';
import { describeSignInError } from './sign-in-errors';

const awsError = (name: string): Error =>
  Object.assign(new Error(''), { name, $metadata: { httpStatusCode: 400 } });

describe('describeSignInError', () => {
  const classic = { startUrl: 'https://d-1.awsapps.com/start', region: 'us-east-1' };

  it('explains an InvalidRequestException as a URL/region mismatch', () => {
    const { message, configuration } = describeSignInError(
      awsError('InvalidRequestException'),
      classic,
    );
    expect(configuration).toBe(true);
    expect(message).toContain('IAM Identity Center in us-east-1 did not accept');
    expect(message).toContain('https://d-1.awsapps.com/start');
    expect(message).toContain('Edit');
    expect(message).toContain('InvalidRequestException');
  });

  it('names the right region when the portal URL contains it', () => {
    const { message } = describeSignInError(awsError('InvalidRequestException'), {
      startUrl: 'https://ssoins-abc.portal.eu-west-1.app.aws',
      region: 'us-east-1',
    });
    expect(message).toContain('The URL belongs to eu-west-1, but the region is set to us-east-1.');
  });

  it('flags a region that does not exist when the endpoint cannot be resolved', () => {
    const error = Object.assign(new Error('getaddrinfo ENOTFOUND oidc.eu-west-9.amazonaws.com'), {
      code: 'ENOTFOUND',
    });
    expect(describeSignInError(error, { ...classic, region: 'eu-west-9' })).toEqual({
      message: expect.stringContaining('that does not look like an AWS region') as string,
      configuration: true,
    });
    expect(describeSignInError(error, classic)).toEqual({
      message: expect.stringContaining('Check your internet connection') as string,
      configuration: false,
    });
  });

  it('falls back to the original message for anything else', () => {
    expect(describeSignInError(new Error('boom'), classic)).toEqual({
      message: 'Could not start the sign-in: boom',
      configuration: false,
    });
  });
});
