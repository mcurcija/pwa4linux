import { app, Menu, nativeImage, Tray, type BrowserWindow } from 'electron';
import { showWindow } from './window';

export interface TrayOptions {
  name: string;
  /** PNG or JPEG: nativeImage can't load SVG on Linux. */
  iconFile: string;
  win: BrowserWindow;
  autostart: { isEnabled(): boolean; set(enabled: boolean): void };
}

// Referenced from module scope so the Tray isn't garbage-collected, which removes the icon.
const alive = new Set<Tray>();

/**
 * Tray icon with Show/Hide, Reload, Start at login and Quit (§3.2). What fires `click`
 * depends on the SNI host (left click, double click or nothing), so everything the click
 * does is in the menu too.
 */
export function createTray({ name, iconFile, win, autostart }: TrayOptions): void {
  const image = nativeImage.createFromPath(iconFile);
  if (image.isEmpty()) console.warn(`pwa4linux: could not load tray icon ${iconFile}`);
  const t = new Tray(image);
  alive.add(t);
  t.setToolTip(name);

  const isShown = (): boolean => win.isVisible() && !win.isMinimized();
  const toggle = (): void => {
    if (win.isDestroyed()) return;
    if (isShown()) win.hide();
    else showWindow(win);
  };

  // MenuItem changes only take effect through setContextMenu() (§3.2), so rebuild it.
  const rebuild = (): void => {
    if (win.isDestroyed()) return;
    t.setContextMenu(
      Menu.buildFromTemplate([
        { label: isShown() ? `Hide ${name}` : `Show ${name}`, click: toggle },
        { label: 'Reload', click: () => win.webContents.reload() },
        { type: 'separator' },
        {
          label: 'Start at login',
          type: 'checkbox',
          checked: autostart.isEnabled(),
          click: (item) => {
            try {
              autostart.set(item.checked);
            } catch (err) {
              console.error(`pwa4linux: could not change autostart: ${(err as Error).message}`);
            }
            rebuild(); // show the real state if writing failed
          },
        },
        { type: 'separator' },
        { label: 'Quit', click: () => app.quit() },
      ]),
    );
  };

  t.on('click', toggle);
  // Keep the Show/Hide label in step with the window.
  win.on('show', rebuild);
  win.on('hide', rebuild);
  win.on('minimize', rebuild);
  win.on('restore', rebuild);
  rebuild();
}
