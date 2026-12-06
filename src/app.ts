import { app, BrowserWindow, Menu, session, type Session } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  isAutostartEnabled,
  setAutostart,
  syncAutostart,
  type AutostartApp,
  type Runtime,
} from './autostart';
import { installBadge, preloadArguments, type BadgeController } from './badge/install';
import { launcherBadge } from './badge/launcher';
import type { Badge } from './badge/sources';
import { bootstrap } from './bootstrap';
import { CliError, parseCli, type CliOptions } from './cli';
import { ConfigError, loadAppConfig } from './config/load';
import type { AppConfig } from './config/schema';
import { desktopId } from './desktop-entry';
import { rasterIcon } from './icon';
import {
  appIcon,
  applicationsDir,
  applySiteIcons,
  hasSiteIcons,
  hasThemedIcon,
  iconThemeDir,
  siteIconName,
  systemDataDirs,
  userDataHome,
} from './launchers';
import { installNotificationClicks } from './notifications';
import { installPermissions } from './permissions';
import { installUrlPolicy } from './policy/install';
import { allowedDomains } from './policy/url';
import { run } from './run';
import { bestSize } from './site-icon';
import { watchSiteIcon } from './site-icon-fetch';
import {
  readSiteIcons,
  removeSiteIcons,
  siteIconsDir,
  type StoredSiteIcons,
} from './site-icon-store';
import { findProtocolArg, resolveProtocolUrl, type Protocol } from './protocols';
import { installScreenshare } from './screenshare/install';
import { decideCookieChange } from './session-cookies';
import { createTray } from './tray';
import { detectTrayHost } from './tray-host';
import { createLinkWindow, createMainWindow, showWindow } from './window';
import { isWayland } from './window-state';

// Running one app (`pwa4linux --app=<id>`): per-app identity, single instance, validated
// config, URL policy, permissions, window, tray, badge, notifications, screen sharing and
// protocol links.

function fail(message: string): never {
  console.error(`pwa4linux: ${message}`);
  app.exit(2);
  throw new Error(message);
}

let cli: CliOptions;
let config: AppConfig;

function loadConfig(): void {
  try {
    cli = parseCli(process.argv);
    const loaded = loadAppConfig(cli.appId, {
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
}

/** A protocol link resolved to the http(s) URL to open, and where to open it. */
interface Link {
  url: string;
  open: NonNullable<Protocol['open']>;
}

/** The protocol link in `argv` (§3.9), if any. Links that leave the app are refused. */
function linkFrom(argv: readonly string[]): Link | undefined {
  const found = findProtocolArg(argv, config.protocols);
  if (!found) return undefined;
  const url = resolveProtocolUrl(found.link, found.protocol, allowedDomains(config));
  if (url === undefined) {
    console.warn(
      `pwa4linux: ignored ${found.protocol.scheme}: link, it does not resolve to this app`,
    );
    return undefined;
  }
  return { url, open: found.protocol.open };
}

/** A link from a launch that happened before the window existed. */
let pendingLink: Link | undefined;

let mainWindow: BrowserWindow | undefined;

let badge: BadgeController | undefined;

/** Dev-only: Ctrl+Shift+B cycles the badge through 3, 42, the flag and off. */
function installDevBadgeHotkey(): void {
  const badges: Badge[] = [3, 42, 'flag', 0];
  let next = 0;
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'editMenu' },
      { role: 'viewMenu' },
      {
        label: 'Dev',
        submenu: [
          {
            label: 'Cycle badge',
            accelerator: 'CommandOrControl+Shift+B',
            click: () => {
              const value = badges[next]!;
              next = (next + 1) % badges.length;
              console.log(`pwa4linux: dev badge → ${value}`);
              badge?.set(value);
            },
          },
        ],
      },
    ]),
  );
}

const appsDir = path.join(app.getAppPath(), 'apps');
const iconsDir = path.join(appsDir, 'icons');

function dataHome(): string {
  return userDataHome(process.env, app.getPath('home'));
}

function autostartTarget(): { configHome: string; app: AutostartApp; runtime: Runtime } {
  return {
    // appData is $XDG_CONFIG_HOME or ~/.config, the parent of autostart/.
    configHome: app.getPath('appData'),
    app: {
      appId: config.id,
      name: config.name,
      // The themed name survives a moved AppImage; a path into its mount would not.
      icon: hasSiteIcons(dataHome(), config.id)
        ? siteIconName(config.id)
        : hasThemedIcon([dataHome(), ...systemDataDirs(process.env)], config.id)
          ? desktopId(config.id)
          : appIcon(config.icon, appsDir),
    },
    runtime: {
      execPath: process.execPath,
      appPath: app.getAppPath(),
      isPackaged: app.isPackaged,
      appImage: process.env.APPIMAGE,
    },
  };
}

/** Permissions, notification clicks and screen sharing (§3.5–3.7), before any page loads. */
function installWebHandlers(): void {
  const debug = !app.isPackaged;
  const ses = session.defaultSession;
  const allow = installPermissions(
    ses,
    { granted: new Set(config.permissions), domains: allowedDomains(config) },
    debug,
  );
  installScreenshare(ses, {
    appName: config.name,
    wayland: isWayland(app.commandLine.getSwitchValue('ozone-platform'), process.env),
    allow,
  });
  installNotificationClicks();
  if (config.persistSessionCookies) installSessionCookies(ses, debug);
}

/** Re-sets session cookies as persistent ones so the sign-in survives a restart (§3.8.1). */
function installSessionCookies(ses: Session, debug: boolean): void {
  const domains = allowedDomains(config);
  ses.cookies.on('changed', (_event, cookie, cause, removed) => {
    const action = decideCookieChange(cookie, cause, removed, domains, Date.now() / 1000);
    if (!action) return;
    const done =
      action.kind === 'set'
        ? ses.cookies.set(action.details)
        : ses.cookies.remove(action.url, action.name);
    // Names only: the values are credentials.
    if (debug) console.log(`pwa4linux: session cookie ${action.kind} ${cookie.name} (${cause})`);
    done.catch((err: Error) => {
      console.warn(`pwa4linux: could not ${action.kind} cookie ${cookie.name}: ${err.message}`);
    });
  });
}

/** The PNG for tray and window: a downloaded site icon, else the bundled raster icon. */
function trayIconFile(icons: StoredSiteIcons | undefined): string {
  const size = icons && bestSize(icons.files.keys());
  const site = size === undefined ? undefined : icons?.files.get(size);
  return site ?? rasterIcon(config.icon, path.join(iconsDir, 'default.png'), existsSync);
}

/**
 * Brings the icon theme and the launcher in line with the stored site icons (or takes the
 * site icon back when `siteIcon` is off), then refreshes the desktop's caches. Best effort.
 */
function applySiteIconFiles(icons: StoredSiteIcons | undefined): void {
  const home = dataHome();
  try {
    const changes = applySiteIcons(home, systemDataDirs(process.env), config.id, icons?.files);
    if (changes.icons) void run('gtk-update-icon-cache', ['-q', '-t', '-f', iconThemeDir(home)]);
    if (changes.launcher) void run('update-desktop-database', [applicationsDir(home)]);
  } catch (err) {
    console.error(`pwa4linux: could not install the site icon: ${(err as Error).message}`);
  }
}

async function ready(): Promise<void> {
  // Electron grants every permission until a handler is set, so this comes first.
  installWebHandlers();
  if (!app.isPackaged) installDevBadgeHotkey();

  // Without an SNI host nobody could bring a hidden window back, so never hide (§3.2).
  const trayHost = config.tray.enabled && (await detectTrayHost());
  if (config.tray.enabled && !trayHost) {
    console.warn('pwa4linux: no tray host (StatusNotifierWatcher) found, close will quit');
  }

  const link = pendingLink ?? linkFrom(process.argv);
  pendingLink = undefined;
  const intoMain = link?.open === 'main';

  const siteIcons = siteIconsDir(app.getPath('userData'));
  const storedIcons = config.siteIcon ? readSiteIcons(siteIcons) : undefined;
  if (!config.siteIcon) removeSiteIcons(siteIcons);
  applySiteIconFiles(storedIcons);

  const win = createMainWindow({
    config,
    url: intoMain ? link.url : config.startUrl,
    closeToTray: trayHost && config.tray.closeToTray,
    // A link launch is for something to look at: never hide its window.
    hidden: !intoMain && trayHost && (config.tray.startInTray || cli.hidden),
    preload: path.join(__dirname, 'preload.js'),
    preloadArguments: preloadArguments(config),
  });
  mainWindow = win;
  win.on('closed', () => (mainWindow = undefined));
  // X11 takes the window icon from here; Wayland compositors use the launcher's Icon=.
  if (storedIcons) win.setIcon(trayIconFile(storedIcons));
  if (link?.open === 'window') createLinkWindow(config, link.url);

  const target = autostartTarget();
  try {
    syncAutostart(
      target.configHome,
      path.join(app.getPath('userData'), 'autostart-applied'),
      config.autostart,
      target.app,
      target.runtime,
    );
  } catch (err) {
    console.error(`pwa4linux: could not update autostart: ${(err as Error).message}`);
  }

  const tray = config.tray.enabled
    ? createTray({
        name: config.name,
        iconFile: trayIconFile(storedIcons),
        win,
        autostart: {
          isEnabled: () => isAutostartEnabled(target.configHome, config.id),
          set: (enabled) => setAutostart(target.configHome, enabled, target.app, target.runtime),
        },
        overlay: config.badge.trayOverlay,
      })
    : undefined;

  if (config.siteIcon) {
    const start = new URL(config.startUrl).hostname.toLowerCase();
    watchSiteIcon({
      win,
      ses: session.defaultSession,
      domains: [start, ...config.internalDomains],
      dir: siteIcons,
      onChange: (icons) => {
        applySiteIconFiles(icons);
        const file = trayIconFile(icons);
        tray?.setIcon(file);
        if (!win.isDestroyed()) win.setIcon(file);
      },
      debug: !app.isPackaged,
    });
  }

  badge = installBadge(
    win,
    config,
    {
      launcher: launcherBadge({
        setBadgeCount: (count) => app.setBadgeCount(count),
        desktopFile: `${desktopId(config.id)}.desktop`,
        forceDbus: config.badge.forceDbus,
      }),
      tray: tray?.setBadge,
    },
    !app.isPackaged,
  );
}

function start(): void {
  installUrlPolicy(allowedDomains(config));

  app.on('second-instance', (_event, argv) => {
    const link = linkFrom(argv);
    if (!mainWindow) {
      pendingLink = link ?? pendingLink; // still starting up: ready() opens it
      return;
    }
    if (link?.open === 'window') {
      createLinkWindow(config, link.url);
      return;
    }
    if (link) {
      mainWindow.loadURL(link.url).catch((err: Error) => {
        console.error(`pwa4linux: could not open link: ${err.message}`);
      });
    }
    showWindow(mainWindow);
  });

  app
    .whenReady()
    .then(ready)
    .catch((err: Error) => {
      console.error(`pwa4linux: startup failed: ${err.stack ?? err.message}`);
      app.exit(1);
    });

  app.on('window-all-closed', () => app.quit());
}

/** Entry for `pwa4linux --app=<id>`. */
export function runApp(): void {
  loadConfig();
  if (bootstrap(config)) {
    start();
  } else {
    // Another instance of this app is running; it gets a second-instance event with our
    // argv (and any link in it) and focuses.
    app.quit();
  }
}
