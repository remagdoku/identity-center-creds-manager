import path from 'node:path';
import {
  BrowserWindow,
  Menu,
  Notification,
  app,
  clipboard,
  nativeTheme,
  net,
  powerMonitor,
  safeStorage,
  session,
} from 'electron';
import { IpcChannels } from '../shared/ipc';
import { CredentialsManager } from './core/credentials-manager';
import { CredentialsStore, resolveCredentialsFilePath } from './core/credentials-store';
import { IdentityCenterClient } from './core/identity-center-client';
import { SecretStore } from './core/secret-store';
import { StateStore } from './core/state-store';
import { fetchLatestRelease } from './core/update-check';
import { registerIpcHandlers } from './ipc';
import {
  lockDownSession,
  lockDownWebContents,
  openTrustedExternal,
  registerAppScheme,
  rendererEntryUrl,
  serveRenderer,
} from './security';
import { AppTray } from './tray';

const MAINTENANCE_INTERVAL_MS = 30_000;

let mainWindow: BrowserWindow | undefined;
let tray: AppTray | undefined;
let manager: CredentialsManager | undefined;
let quitting = false;
let shutDown = false;
let trayHintShown = false;

app.enableSandbox();
registerAppScheme();
lockDownWebContents();

if (!app.requestSingleInstanceLock()) {
  // Two instances would fight over the same credentials file.
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      console.error('Failed to start:', error);
      app.exit(1);
    });
}

function notify(title: string, body: string): void {
  if (Notification.isSupported()) new Notification({ title, body }).show();
}

async function start(): Promise<void> {
  lockDownSession(session.defaultSession);
  serveRenderer(path.join(__dirname, '../renderer'));
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]));
  } else {
    Menu.setApplicationMenu(null);
  }

  const userData = app.getPath('userData');
  manager = new CredentialsManager({
    credentials: new CredentialsStore(resolveCredentialsFilePath()),
    secrets: await SecretStore.open(path.join(userData, 'sessions.bin'), safeStorage),
    state: new StateStore(path.join(userData, 'state.json')),
    createClient: (region) => new IdentityCenterClient(region),
    openExternal: openTrustedExternal,
    copyToClipboard: (text) => clipboard.writeText(text),
    notify,
    appVersion: app.getVersion(),
    // net.fetch goes through Chromium's network stack, so system proxy settings apply.
    fetchLatestRelease: () => fetchLatestRelease((url, init) => net.fetch(url, init)),
  });
  const core = manager;

  registerIpcHandlers(core);
  tray = new AppTray(path.join(app.getAppPath(), 'resources'), {
    show: showWindow,
    disableAll: () => core.disableAllProfiles(),
    quit: () => app.quit(),
  });
  core.onChange((snapshot) => {
    tray?.update(snapshot.activeProfileCount);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IpcChannels.snapshot, snapshot);
    }
  });

  createWindow();
  await core.start();

  const maintain = (): void =>
    void core.tick().catch((error: unknown) => console.error('Maintenance failed:', error));
  setInterval(maintain, MAINTENANCE_INTERVAL_MS);
  // Timers do not run while the machine sleeps: catch up as soon as it wakes.
  powerMonitor.on('resume', maintain);
  powerMonitor.on('unlock-screen', maintain);
  powerMonitor.on('shutdown', shutdown);
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1040,
    height: 760,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: 'Identity Center Creds Manager',
    icon: path.join(app.getAppPath(), 'resources', 'icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#16191f' : '#f5f6f8',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('close', (event) => {
    if (quitting) return;
    // Keep running in the tray so credentials keep being refreshed.
    event.preventDefault();
    mainWindow?.hide();
    if (!trayHintShown) {
      trayHintShown = true;
      notify(
        'Still running',
        'Profiles keep refreshing in the background. Use Quit in the tray menu to exit.',
      );
    }
  });
  // Windows log-off / shutdown does not always emit before-quit.
  mainWindow.on('session-end', shutdown);
  void mainWindow.loadURL(rendererEntryUrl());
}

function showWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  mainWindow?.show();
  mainWindow?.focus();
}

/** Idempotent: may be reached from before-quit, OS shutdown and session end. */
function shutdown(): void {
  if (shutDown) return;
  shutDown = true;
  quitting = true;
  try {
    manager?.shutdown();
  } catch (error) {
    console.error('Cleanup on exit failed:', error);
  }
  tray?.destroy();
}

app.on('before-quit', shutdown);
app.on('activate', showWindow);
app.on('window-all-closed', () => {
  // The app lives in the tray; quitting happens explicitly from the tray menu.
});
