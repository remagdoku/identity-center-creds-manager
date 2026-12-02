/** Helpers to read AWS SDK errors, which carry their details in loosely typed fields. */

export function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, name } = error as { code?: unknown; name?: unknown };
  if (typeof code === 'string') return code;
  return typeof name === 'string' ? name : undefined;
}

export function isAwsServiceError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && '$metadata' in error;
}

/** HTTP status of the response an AWS SDK error was built from, if any. */
export function httpStatus(error: unknown): number | undefined {
  if (!isAwsServiceError(error)) return undefined;
  const status = (error as { $metadata?: { httpStatusCode?: unknown } }).$metadata?.httpStatusCode;
  return typeof status === 'number' ? status : undefined;
}

/**
 * True when AWS refused the bearer token itself. The portal API normally says so with an
 * `UnauthorizedException`, but when the response carries no error type the SDK reports a bare
 * `UnknownError`, and only the HTTP status tells what happened.
 */
export function isRejectedToken(error: unknown): boolean {
  const status = httpStatus(error);
  return status === 401 || status === 403;
}

/**
 * A one-line explanation of an AWS SDK error. `UnknownError` (no error type in the response) and
 * empty messages explain nothing on their own, so the HTTP status is spelled out instead.
 */
export function describeAwsError(error: unknown): string {
  const code = errorCode(error);
  const status = httpStatus(error);
  const message = error instanceof Error ? error.message.trim() : '';
  const meaningfulMessage = message && message !== code && message !== 'UnknownError';

  if (status === undefined) {
    if (meaningfulMessage) return message;
    return code ?? String(error);
  }
  if (status === 429 || code === 'TooManyRequestsException') {
    return 'AWS is throttling requests (too many requests). Wait a moment and try again.';
  }
  const details = [code && code !== 'UnknownError' ? code : undefined, `HTTP ${status}`]
    .filter(Boolean)
    .join(', ');
  if (meaningfulMessage) return `${message} (${details})`;
  if (status >= 500) {
    return `IAM Identity Center had an internal problem (${details}). Try again in a moment.`;
  }
  return `IAM Identity Center rejected the request without saying why (${details}).`;
}
