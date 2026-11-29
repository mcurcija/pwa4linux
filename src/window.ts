import { app, BrowserWindow, dialog, screen } from 'electron';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AppConfig } from './config/schema';
import {
  captureState,
  isWayland,
  parseWindowState,
  restoreBounds,
  type WindowState,
} from './window-state';

export interface MainWindowOptions {
  config: AppConfig;
  /** What to load: the startUrl, or the URL a protocol link resolved to. */
  url: string;
  /** Whether closing may hide the window: closeToTray is on and a tray host exists. */
  closeToTray: boolean;
  /** Create the window without showing it (startInTray, --hidden). */
  hidden: boolean;
  /** Absolute path of the compiled preload script. */
  preload: string;
  /** Passed to the preload as process.argv entries. */
  preloadArguments: string[];
}

let isQuitting = false;
app.on('before-quit', () => (isQuitting = true));

function stateFile(): string {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function readState(): WindowState | undefined {
  try {
    return parseWindowState(JSON.parse(readFileSync(stateFile(), 'utf8')));
  } catch {
    return undefined; // missing or corrupt: use the config size
  }
}

function writeState(state: WindowState): void {
  const file = stateFile();
  try {
    writeFileSync(`${file}.tmp`, JSON.stringify(state) + '\n');
    renameSync(`${file}.tmp`, file);
  } catch (err) {
    console.error(`pwa4linux: could not save window state: ${(err as Error).message}`);
  }
}

/** Saves size (and position on X11) on resize/move, debounced, and when the window closes. */
function persistState(win: BrowserWindow, withPosition: boolean): void {
  let timer: NodeJS.Timeout | undefined;
  const save = (): void => {
    clearTimeout(timer);
    timer = undefined;
    if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    writeState(captureState(win.getNormalBounds(), win.isMaximized(), withPosition));
  };
  const schedule = (): void => {
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  };
  win.on('resize', schedule);
  win.on('move', schedule);
  win.on('maximize', schedule);
  win.on('unmaximize', schedule);
  win.on('close', save);
}

export function showWindow(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

export function createMainWindow({
  config,
  url,
  closeToTray,
  hidden,
  preload,
  preloadArguments,
}: MainWindowOptions): BrowserWindow {
  const { window: size } = config;
  // Positions are meaningless on Wayland: the compositor places windows (§3.4).
  const withPosition = !isWayland(app.commandLine.getSwitchValue('ozone-platform'), process.env);
  const bounds = restoreBounds(
    size.rememberSize ? readState() : undefined,
    size,
    screen.getAllDisplays().map((d) => d.workArea),
    withPosition,
  );

  const win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    ...(bounds.x !== undefined && bounds.y !== undefined ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: size.minWidth,
    minHeight: size.minHeight,
    title: config.name,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload,
      additionalArguments: preloadArguments,
      // Notifications and calls must keep working while the window is hidden (§7).
      backgroundThrottling: false,
    },
  });
  if (size.rememberSize) persistState(win, withPosition);

  win.on('close', (event) => {
    if (isQuitting || !closeToTray) return; // closes; window-all-closed then quits
    event.preventDefault();
    win.hide();
  });

  if (hidden) {
    // maximize() would also show the window, so wait until it is first shown.
    if (bounds.maximized) win.once('show', () => win.maximize());
  } else {
    if (bounds.maximized) win.maximize();
    win.show();
  }

  load(win, config, url);
  return win;
}

function load(win: BrowserWindow, config: AppConfig, url: string): void {
  win.loadURL(url).catch((err: Error) => {
    dialog.showErrorBox(config.name, `Failed to load ${url}\n\n${err.message}`);
  });
}

/**
 * A window of its own for a protocol link with `open: "window"`, e.g. an Outlook compose
 * form for a mailto: link, so the main window keeps its state. Same session and URL
 * policy as the main window; no preload, so it doesn't report badges.
 */
export function createLinkWindow(config: AppConfig, url: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 1000,
    height: 760,
    minWidth: config.window.minWidth,
    minHeight: config.window.minHeight,
    title: config.name,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  load(win, config, url);
  return win;
}
