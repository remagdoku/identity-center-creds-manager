import { isKnownRegion, regionFromPortalUrl } from '../../shared/regions';

const NETWORK_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENETUNREACH',
]);

const FIX_HINT = 'Use "Edit" to correct it.';

export interface SignInErrorDescription {
  message: string;
  /** True when the URL or region is the likely culprit, so the UI can offer to edit them. */
  configuration: boolean;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, name } = error as { code?: unknown; name?: unknown };
  if (typeof code === 'string') return code;
  return typeof name === 'string' ? name : undefined;
}

function isAwsServiceError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && '$metadata' in error;
}

/**
 * Turns a failure to start the device sign-in into something the user can act on. AWS answers a
 * start URL that does not belong to the region's Identity Center with a bare
 * `InvalidRequestException` and no message, which on its own explains nothing.
 */
export function describeSignInError(
  error: unknown,
  ic: { startUrl: string; region: string },
): SignInErrorDescription {
  const code = errorCode(error);
  const { region, startUrl } = ic;

  if (code && NETWORK_CODES.has(code)) {
    if (!isKnownRegion(region)) {
      return {
        message: `Could not reach IAM Identity Center in "${region}": that does not look like an AWS region. ${FIX_HINT}`,
        configuration: true,
      };
    }
    return {
      message: `Could not reach IAM Identity Center in ${region} (${code}). Check your internet connection or proxy.`,
      configuration: false,
    };
  }

  if (isAwsServiceError(error) && code !== 'InvalidClientException') {
    const urlRegion = regionFromPortalUrl(startUrl);
    const regionHint =
      urlRegion && urlRegion !== region
        ? `The URL belongs to ${urlRegion}, but the region is set to ${region}.`
        : `Check that ${region} is the region where IAM Identity Center is enabled (IAM Identity Center console → Settings) and that the URL is your AWS access portal URL.`;
    return {
      message: `IAM Identity Center in ${region} did not accept the access portal URL ${startUrl}. ${regionHint} ${FIX_HINT} (AWS error: ${code ?? 'unknown'})`,
      configuration: true,
    };
  }

  const message = error instanceof Error ? error.message || error.name : String(error);
  return { message: `Could not start the sign-in: ${message}`, configuration: false };
}
