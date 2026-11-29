import { RELEASES_PAGE_URL } from './update-check';

/** Hosts AWS uses for the device sign-in page; anything else is refused. */
const TRUSTED_EXTERNAL_HOST_SUFFIXES = [
  '.amazonaws.com',
  '.awsapps.com',
  '.app.aws',
  '.signin.aws',
  '.amazonaws.com.cn',
  '.awsapps.cn',
];

/** True for an https AWS sign-in page or this app's own GitHub releases page. */
export function isTrustedExternalUrl(url: URL): boolean {
  if (url.protocol !== 'https:') return false;
  const href = url.toString();
  return (
    TRUSTED_EXTERNAL_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix)) ||
    href === RELEASES_PAGE_URL ||
    href.startsWith(`${RELEASES_PAGE_URL}/`)
  );
}
