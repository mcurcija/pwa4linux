import { app, BrowserWindow, dialog, Menu } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { bootstrap } from './bootstrap';
import { CliError, parseCli } from './cli';
import { applyDomainOverride } from './config/override';
import { installUrlPolicy } from './policy/install';

// Phase 1: per-app identity, single instance and a minimal URL policy.
// Config validation (Phase 2) and the full URL policy (Phase 3) follow.

interface MinimalAppConfig {
  id: string;
  name: string;
  startUrl: string;
  internalDomains?: string[];
  authDomains?: string[];
}

function loadAppConfig(appId: string): MinimalAppConfig {
  const file = path.join(app.getAppPath(), 'apps', `${appId}.json`);
  const base = JSON.parse(readFileSync(file, 'utf8')) as MinimalAppConfig;

  // Optional user override, e.g. the organisation's IdP in authDomains (§3.1, §5.3).
  const userFile = path.join(app.getPath('appData'), 'pwa4linux', `${appId}.json`);
  if (!existsSync(userFile)) return base;
  return applyDomainOverride(base, JSON.parse(readFileSync(userFile, 'utf8')), userFile);
}

/** Start URL host plus the configured internal and auth domains (§3.1). */
function allowedDomains(cfg: MinimalAppConfig): string[] {
  const extra = [...(cfg.internalDomains ?? []), ...(cfg.authDomains ?? [])];
  return [new URL(cfg.startUrl).hostname, ...extra.filter((d) => typeof d === 'string')];
}

function fail(message: string): never {
  console.error(`pwa4linux: ${message}`);
  app.exit(2);
  throw new Error(message);
}

let config: MinimalAppConfig;
try {
  config = loadAppConfig(parseCli(process.argv).appId);
} catch (err) {
  if (err instanceof CliError) fail(err.message);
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
    width: 1280,
    height: 800,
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

if (bootstrap(config.id)) {
  start();
} else {
  // Another instance of this app is running; it gets a second-instance event and focuses.
  app.quit();
}
