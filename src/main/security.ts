import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, net, protocol, shell, type Session, type WebFrameMain } from 'electron';
import { RELEASES_PAGE_URL } from './core/update-check';

/**
 * The renderer is served from a custom `app://renderer/` origin instead of `file://`, so that the
 * Content-Security-Policy `'self'` only covers the bundled UI files and nothing else on disk.
 */
const APP_SCHEME = 'app';
const APP_HOST = 'renderer';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

/** Hosts AWS uses for the device sign-in page; anything else is refused. */
const TRUSTED_EXTERNAL_HOST_SUFFIXES = [
  '.amazonaws.com',
  '.awsapps.com',
  '.app.aws',
  '.amazonaws.com.cn',
  '.awsapps.cn',
];

const devServerUrl = !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined;

/** Must run before the app is ready. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/** Serves the built renderer from `rendererDir`, refusing any path that escapes it. */
export function serveRenderer(rendererDir: string): void {
  const root = path.resolve(rendererDir);
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== APP_HOST) return new Response('Not found', { status: 404 });
    const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const filePath = path.resolve(root, `.${relative}`);
    if (filePath !== root && !filePath.startsWith(root + path.sep)) {
      return new Response('Forbidden', { status: 403 });
    }
    return net.fetch(pathToFileURL(filePath).toString());
  });
}

export function rendererEntryUrl(): string {
  return devServerUrl ?? `${APP_ORIGIN}/index.html`;
}

/** `URL.origin` is "null" for custom schemes, so compare scheme and host explicitly. */
function originOf(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return undefined;
  }
}

function isTrustedOrigin(url: string): boolean {
  const origin = originOf(url);
  return (
    origin !== undefined &&
    (origin === APP_ORIGIN || (!!devServerUrl && origin === originOf(devServerUrl)))
  );
}

/** IPC messages are only accepted from the app's own top-level page. */
export function isTrustedSender(frame: WebFrameMain | null): boolean {
  return !!frame && frame.parent === null && isTrustedOrigin(frame.url);
}

/** The renderer never needs camera, notifications, clipboard-read, etc. */
export function lockDownSession(session: Session): void {
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
}

/** Blocks navigation, pop-ups and <webview> for every web contents the app creates. */
export function lockDownWebContents(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-navigate', (event, url) => {
      if (!isTrustedOrigin(url)) event.preventDefault();
    });
    contents.on('will-redirect', (event, url) => {
      if (!isTrustedOrigin(url)) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}

/**
 * Opens a URL in the user's default browser after checking it is an AWS sign-in page or this
 * app's own GitHub releases page.
 */
export async function openTrustedExternal(rawUrl: string): Promise<void> {
  const url = new URL(rawUrl);
  const href = url.toString();
  const trusted =
    url.protocol === 'https:' &&
    (TRUSTED_EXTERNAL_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix)) ||
      href === RELEASES_PAGE_URL ||
      href.startsWith(`${RELEASES_PAGE_URL}/`));
  if (!trusted) throw new Error(`Refusing to open untrusted URL ${url.origin}.`);
  await shell.openExternal(url.toString());
}
