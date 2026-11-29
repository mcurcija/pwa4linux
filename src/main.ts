import { app, BrowserWindow, dialog, Menu } from 'electron';
import path from 'node:path';
import { bootstrap } from './bootstrap';
import { CliError, parseCli } from './cli';
import { ConfigError, loadAppConfig } from './config/load';
import type { AppConfig } from './config/schema';
import { installUrlPolicy } from './policy/install';

// Per-app identity, single instance, validated config and a minimal URL policy.
// The full URL policy (Phase 3) and window/tray (Phase 4) follow.

/** Start URL host plus the configured internal and auth domains (§3.1). */
function allowedDomains(cfg: AppConfig): string[] {
  return [new URL(cfg.startUrl).hostname, ...cfg.internalDomains, ...cfg.authDomains];
}

function fail(message: string): never {
  console.error(`pwa4linux: ${message}`);
  app.exit(2);
  throw new Error(message);
}

let config: AppConfig;
try {
  const loaded = loadAppConfig(parseCli(process.argv).appId, {
    appsDir: path.join(app.getAppPath(), 'apps'),
    // getPath('appData') is $XDG_CONFIG_HOME or ~/.config, and is usable before ready.
    userDir: path.join(app.getPath('appData'), 'pwa4linux'),
  });
  config = loaded.config;
  console.log(`pwa4linux: config from ${loaded.sources.join(' + ')}`);
} catch (err) {
  if (err instanceof CliError) fail(err.message);
  if (err instanceof ConfigError) fail(`invalid config\n${err.message}`);
  fail(`Could not load app config: ${(err as Error).message}`);
}

let mainWindow: BrowserWindow | undefined;

/** Dev-only: Ctrl+Shift+B cycles the taskbar badge through 3, 42 and off (Phase 1, step 4). */
function installDevBadgeHotkey(): void {
  const counts = [3, 42, 0];
  let next = 0;
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'editMenu' },
      { role: 'viewMenu' },
      {
        label: 'Dev',
        submenu: [
          {
            label: 'Cycle badge count',
            accelerator: 'CommandOrControl+Shift+B',
            click: () => {
              const count = counts[next]!;
              next = (next + 1) % counts.length;
              const ok = app.setBadgeCount(count);
              console.log(`pwa4linux: setBadgeCount(${count}) → ${ok}`);
            },
          },
        ],
      },
    ]),
  );
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: config.window.width,
    height: config.window.height,
    minWidth: config.window.minWidth,
    minHeight: config.window.minHeight,
    title: config.name,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  mainWindow = win;
  win.on('closed', () => (mainWindow = undefined));
  win.loadURL(config.startUrl).catch((err: Error) => {
    dialog.showErrorBox(config.name, `Failed to load ${config.startUrl}\n\n${err.message}`);
  });
}

function start(): void {
  installUrlPolicy(allowedDomains(config));

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    if (!app.isPackaged) installDevBadgeHotkey();
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
}

if (bootstrap(config)) {
  start();
} else {
  // Another instance of this app is running; it gets a second-instance event and focuses.
  app.quit();
}
