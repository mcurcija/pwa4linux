import { app, BrowserWindow, dialog } from 'electron';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CliError, parseCli } from './cli';

// Phase 0 skeleton: load an app's start URL in a window.
// Config validation (Phase 2), identity/single-instance (Phase 1) and URL policy (Phase 3) follow.

interface MinimalAppConfig {
  id: string;
  name: string;
  startUrl: string;
}

function loadAppConfig(appId: string): MinimalAppConfig {
  const file = path.join(app.getAppPath(), 'apps', `${appId}.json`);
  return JSON.parse(readFileSync(file, 'utf8')) as MinimalAppConfig;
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
  win.loadURL(config.startUrl).catch((err: Error) => {
    dialog.showErrorBox(config.name, `Failed to load ${config.startUrl}\n\n${err.message}`);
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => app.quit());
