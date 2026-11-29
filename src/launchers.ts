// Launcher (.desktop) and icon installation for `pwa4linux install/uninstall/list`
// (§3.9): no electron imports, so it can be unit-tested against temp dirs.
//
//   <dataHome>/applications/pwa4linux-<id>.desktop
//   <dataHome>/icons/hicolor/scalable/apps/pwa4linux-<id>.svg
//   <dataHome>/icons/hicolor/<n>x<n>/apps/pwa4linux-<id>.png
//
// dataHome is $XDG_DATA_HOME or ~/.local/share. The deb/rpm packages ship the same layout
// under /usr/share (system-files.ts); those launchers are found through $XDG_DATA_DIRS.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { launchCommand, type Runtime } from './autostart';
import { desktopId, renderDesktopEntry } from './desktop-entry';

/** hicolor sizes that every icon theme index lists. */
const ICON_SIZES = new Set([16, 22, 24, 32, 48, 64, 96, 128, 192, 256, 512]);

export interface LauncherApp {
  appId: string;
  name: string;
  /** Absolute path of the SVG or PNG icon. A PNG next to an SVG is installed too. */
  icon: string;
  /** URL schemes for MimeType= (the app config's protocols). */
  schemes: readonly string[];
}

export function applicationsDir(dataHome: string): string {
  return path.join(dataHome, 'applications');
}

export function launcherFile(dataHome: string, appId: string): string {
  return path.join(applicationsDir(dataHome), `${desktopId(appId)}.desktop`);
}

/** $XDG_DATA_HOME, or ~/.local/share. */
export function userDataHome(env: NodeJS.ProcessEnv, homeDir: string): string {
  const dir = env.XDG_DATA_HOME;
  return dir && path.isAbsolute(dir) ? dir : path.join(homeDir, '.local', 'share');
}

/** $XDG_DATA_DIRS as a list, with the spec's default `/usr/local/share:/usr/share`. */
export function systemDataDirs(env: NodeJS.ProcessEnv): string[] {
  const dirs = (env.XDG_DATA_DIRS ?? '').split(':').filter((d) => path.isAbsolute(d));
  return dirs.length > 0 ? dirs : ['/usr/local/share', '/usr/share'];
}

/** The first system-wide launcher for the app (e.g. from the rpm), if any. */
export function systemLauncher(dataDirs: readonly string[], appId: string): string | undefined {
  return dataDirs.map((dir) => launcherFile(dir, appId)).find((file) => existsSync(file));
}

/** The app's icon, or the bundled default for apps without one. */
export function appIcon(icon: string | undefined, appsDir: string): string {
  return icon ?? path.join(appsDir, 'icons', 'default.svg');
}

export function iconThemeDir(dataHome: string): string {
  return path.join(dataHome, 'icons', 'hicolor');
}

export function isLauncherInstalled(dataHome: string, appId: string): boolean {
  return existsSync(launcherFile(dataHome, appId));
}

/** Width of a square PNG from its IHDR chunk, or undefined if it isn't one. */
export function squarePngSize(data: Uint8Array): number | undefined {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (data.length < 24 || signature.some((b, i) => data[i] !== b)) return undefined;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (String.fromCharCode(...data.subarray(12, 16)) !== 'IHDR') return undefined;
  const width = view.getUint32(16);
  return width > 0 && width === view.getUint32(20) ? width : undefined;
}

/** Theme-relative destinations for the app's icon files: [source, destination][]. */
export function iconFiles(appId: string, icon: string): [string, string][] {
  const name = desktopId(appId);
  const files: [string, string][] = [];
  const svg = /\.svg$/i.test(icon) ? icon : undefined;
  const png = svg ? svg.replace(/\.svg$/i, '.png') : /\.png$/i.test(icon) ? icon : undefined;
  if (svg && existsSync(svg)) files.push([svg, path.join('scalable', 'apps', `${name}.svg`)]);
  if (png && existsSync(png)) {
    const size = squarePngSize(readFileSync(png));
    if (size !== undefined && ICON_SIZES.has(size)) {
      files.push([png, path.join(`${size}x${size}`, 'apps', `${name}.png`)]);
    }
  }
  return files;
}

function writeAtomic(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

export interface InstallResult {
  desktopFile: string;
  /** Installed icon files; empty if the icon is referenced by its path instead. */
  icons: string[];
}

/**
 * Writes the launcher and copies the icons into the hicolor theme. Icon= names the themed
 * icon, or the file path when no size could be installed (an odd-sized or non-PNG raster).
 * The launcher declares the app's schemes but never makes it the default handler.
 */
export function installLauncher(
  dataHome: string,
  app: LauncherApp,
  runtime: Runtime,
): InstallResult {
  const theme = iconThemeDir(dataHome);
  const icons = iconFiles(app.appId, app.icon).map(([src, rel]) => {
    const dest = path.join(theme, rel);
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    return dest;
  });
  const desktopFile = launcherFile(dataHome, app.appId);
  writeAtomic(
    desktopFile,
    renderDesktopEntry({
      appId: app.appId,
      name: app.name,
      comment: `${app.name} (pwa4linux)`,
      exec: launchCommand(runtime, app.appId),
      icon: icons.length > 0 ? desktopId(app.appId) : app.icon,
      schemes: app.schemes,
    }),
  );
  return { desktopFile, icons };
}

/** Installed hicolor icon files of the app under one data dir (any size). */
function installedIcons(dataDir: string, appId: string): string[] {
  const theme = iconThemeDir(dataDir);
  if (!existsSync(theme)) return [];
  return readdirSync(theme).flatMap((size) =>
    ['svg', 'png']
      .map((ext) => path.join(theme, size, 'apps', `${desktopId(appId)}.${ext}`))
      .filter((file) => existsSync(file)),
  );
}

/**
 * True when `pwa4linux install` or the package put the app's icon into a hicolor theme, so
 * other entries can name it (`Icon=pwa4linux-<id>`) instead of a path into the runtime,
 * which for an AppImage is a mount that only exists while it runs.
 */
export function hasThemedIcon(dataDirs: readonly string[], appId: string): boolean {
  return dataDirs.some((dir) => installedIcons(dir, appId).length > 0);
}

/** Removes the launcher and every installed icon size. Returns the removed files. */
export function uninstallLauncher(dataHome: string, appId: string): string[] {
  const removed: string[] = [];
  const remove = (file: string): void => {
    if (!existsSync(file)) return;
    rmSync(file, { force: true });
    removed.push(file);
  };
  remove(launcherFile(dataHome, appId));
  installedIcons(dataHome, appId).forEach(remove);
  return removed;
}
