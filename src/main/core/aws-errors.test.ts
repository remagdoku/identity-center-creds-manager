import { describe, expect, it } from 'vitest';
import { describeAwsError, isRejectedToken } from './aws-errors';

const awsError = (name: string, status: number, message = ''): Error =>
  Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status } });

describe('describeAwsError', () => {
  it('spells out the HTTP status of an UnknownError', () => {
    expect(describeAwsError(awsError('UnknownError', 400, 'UnknownError'))).toBe(
      'IAM Identity Center rejected the request without saying why (HTTP 400).',
    );
  });

  it('keeps a meaningful message and adds the error type and status', () => {
    expect(
      describeAwsError(awsError('UnauthorizedException', 401, 'Session token not found')),
    ).toBe('Session token not found (UnauthorizedException, HTTP 401)');
  });

  it('explains server errors and throttling', () => {
    expect(describeAwsError(awsError('UnknownError', 502))).toContain('internal problem');
    expect(describeAwsError(awsError('TooManyRequestsException', 429))).toContain('throttling');
  });

  it('falls back to the message or name of other errors', () => {
    expect(describeAwsError(new Error('boom'))).toBe('boom');
    expect(describeAwsError(Object.assign(new Error(''), { name: 'Weird' }))).toBe('Weird');
    expect(describeAwsError('plain')).toBe('plain');
  });
});

describe('isRejectedToken', () => {
  it('recognises 401 and 403 responses whatever their error type', () => {
    expect(isRejectedToken(awsError('UnknownError', 401))).toBe(true);
    expect(isRejectedToken(awsError('ForbiddenException', 403))).toBe(true);
    expect(isRejectedToken(awsError('UnknownError', 500))).toBe(false);
    expect(isRejectedToken(new Error('no metadata'))).toBe(false);
  });
});
