import path from 'node:path';
import { Menu, Tray, nativeImage } from 'electron';

export interface TrayActions {
  show(): void;
  disableAll(): void;
  quit(): void;
}

/** System tray icon: grey while no profile is active, orange while credentials are on disk. */
export class AppTray {
  private readonly tray: Tray;
  private activeCount = -1;

  constructor(
    private readonly resourcesDir: string,
    private readonly actions: TrayActions,
  ) {
    this.tray = new Tray(this.icon(false));
    this.tray.on('click', () => actions.show());
    this.update(0);
  }

  update(activeCount: number): void {
    if (activeCount === this.activeCount) return;
    this.activeCount = activeCount;
    const active = activeCount > 0;
    this.tray.setImage(this.icon(active));
    const summary = active
      ? `${activeCount} active profile${activeCount === 1 ? '' : 's'} in credentials file`
      : 'No active profiles';
    this.tray.setToolTip(`Identity Center Creds Manager — ${summary}`);
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open', click: () => this.actions.show() },
        { label: summary, enabled: false },
        { type: 'separator' },
        {
          label: 'Switch off all profiles',
          enabled: active,
          click: () => this.actions.disableAll(),
        },
        { type: 'separator' },
        { label: 'Quit', click: () => this.actions.quit() },
      ]),
    );
  }

  destroy(): void {
    this.tray.destroy();
  }

  private icon(active: boolean): Electron.NativeImage {
    // nativeImage picks up the @2x variant automatically on high-DPI displays.
    return nativeImage.createFromPath(
      path.join(this.resourcesDir, active ? 'tray-active.png' : 'tray-idle.png'),
    );
  }
}
