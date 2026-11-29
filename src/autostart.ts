// XDG autostart entries (§3.9): no electron imports. Electron's setLoginItemSettings does
// nothing on Linux, so we write ~/.config/autostart/pwa4linux-<id>.desktop ourselves.

import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { desktopId, renderDesktopEntry } from './desktop-entry';

/** Flag on autostart Exec lines: start hidden in the tray (when one exists). */
export const HIDDEN_FLAG = '--hidden';

export interface Runtime {
  /** process.execPath */
  execPath: string;
  /** app.getAppPath(), passed to the Electron binary in dev runs */
  appPath: string;
  isPackaged: boolean;
  /** $APPIMAGE: the AppImage file. execPath points into its temporary mount. */
  appImage?: string | undefined;
}

/** The command that launches `appId` with this runtime, unquoted. */
export function launchCommand(runtime: Runtime, appId: string): string[] {
  const app = `--app=${appId}`;
  if (runtime.appImage) return [runtime.appImage, app];
  if (runtime.isPackaged) return [runtime.execPath, app];
  return [runtime.execPath, runtime.appPath, app];
}

/** Directories whose contents may vanish: a launcher pointing there breaks later. */
const VOLATILE_DIRS = ['/tmp', '/var/tmp', '/dev/shm', '/run/user'];

function isInside(file: string, dir: string): boolean {
  const rel = path.relative(dir, file);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Why the launch command of this runtime won't survive, or undefined when it looks stable.
 * An AppImage is launched by its own path ($APPIMAGE), which must not be a download left in
 * a temp dir; its mount point (`/tmp/.mount_*`, the execPath) disappears when it exits.
 * `tmpDirs` adds os.tmpdir() and $TMPDIR to the fixed list.
 */
export function launchPathProblem(
  runtime: Runtime,
  tmpDirs: readonly string[] = [],
): string | undefined {
  const dirs = [...VOLATILE_DIRS, ...tmpDirs].filter((d) => path.isAbsolute(d));
  if (runtime.appImage) {
    const dir = dirs.find((d) => isInside(path.resolve(runtime.appImage!), path.resolve(d)));
    if (dir === undefined) return undefined;
    return (
      `${runtime.appImage} is in a temporary directory (${dir}); launchers would break when ` +
      'it is cleaned up. Move the AppImage to a stable place such as ~/Applications and run ' +
      'install again from there.'
    );
  }
  if (runtime.isPackaged && runtime.execPath.split(path.sep).some((p) => p.startsWith('.mount_'))) {
    return (
      `${runtime.execPath} is inside a temporary AppImage mount and $APPIMAGE is not set; ` +
      'run the AppImage file itself.'
    );
  }
  return undefined;
}

/** `configHome` is $XDG_CONFIG_HOME or ~/.config. */
export function autostartFile(configHome: string, appId: string): string {
  return path.join(configHome, 'autostart', `${desktopId(appId)}.desktop`);
}

export interface AutostartApp {
  appId: string;
  name: string;
  icon: string;
}

export function renderAutostartEntry(app: AutostartApp, runtime: Runtime): string {
  return renderDesktopEntry({
    appId: app.appId,
    name: app.name,
    comment: `Start ${app.name} at login`,
    exec: [...launchCommand(runtime, app.appId), HIDDEN_FLAG],
    icon: app.icon,
    urlArg: false,
  });
}

export function isAutostartEnabled(configHome: string, appId: string): boolean {
  return existsSync(autostartFile(configHome, appId));
}

/** Writes or removes the autostart entry. Writing replaces the file atomically. */
export function setAutostart(
  configHome: string,
  enabled: boolean,
  app: AutostartApp,
  runtime: Runtime,
): void {
  const file = autostartFile(configHome, app.appId);
  if (!enabled) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, renderAutostartEntry(app, runtime));
  renameSync(tmp, file);
}

/**
 * Startup sync. The entry itself is the source of truth, toggled from the tray, so the
 * config's `autostart: true` only creates it once per app (`markerFile` records that) and
 * never undoes the user switching it off. An existing entry is rewritten so its Exec line
 * follows a moved AppImage or checkout.
 */
export function syncAutostart(
  configHome: string,
  markerFile: string,
  wanted: boolean,
  app: AutostartApp,
  runtime: Runtime,
): void {
  if (wanted && !existsSync(markerFile)) {
    setAutostart(configHome, true, app, runtime);
    mkdirSync(path.dirname(markerFile), { recursive: true });
    writeFileSync(markerFile, '');
  } else if (isAutostartEnabled(configHome, app.appId)) {
    setAutostart(configHome, true, app, runtime);
  }
}
