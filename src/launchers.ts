// Launcher (.desktop) and icon installation for `pwa4linux install/uninstall/list`
// (§3.9): no electron imports, so it can be unit-tested against temp dirs.
//
//   <dataHome>/applications/pwa4linux-<id>.desktop
//   <dataHome>/icons/hicolor/scalable/apps/pwa4linux-<id>.svg
//   <dataHome>/icons/hicolor/<n>x<n>/apps/pwa4linux-<id>.png
//   <dataHome>/icons/hicolor/<n>x<n>/apps/pwa4linux-<id>-site.png   (icons from the site, #15)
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
import {
  desktopEntryValue,
  desktopId,
  execProgram,
  patchDesktopEntry,
  renderDesktopEntry,
} from './desktop-entry';
import { ICON_SIZES, squarePngSize } from './icon';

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
      icon: hasSiteIcons(dataHome, app.appId)
        ? siteIconName(app.appId)
        : icons.length > 0
          ? desktopId(app.appId)
          : app.icon,
      schemes: app.schemes,
    }),
  );
  return { desktopFile, icons };
}

/** Installed hicolor icon files of the app under one data dir (any size, site icons too). */
function installedIcons(dataDir: string, appId: string): string[] {
  const theme = iconThemeDir(dataDir);
  if (!existsSync(theme)) return [];
  const names = [desktopId(appId), siteIconName(appId)];
  return readdirSync(theme).flatMap((size) =>
    names.flatMap((name) =>
      ['svg', 'png']
        .map((ext) => path.join(theme, size, 'apps', `${name}.${ext}`))
        .filter((file) => existsSync(file)),
    ),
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

/**
 * Themed name of the icons downloaded from the site. A name of its own, because the
 * package's placeholder `scalable/pwa4linux-<id>.svg` matches every size and would win
 * over the downloaded PNGs at sizes the site doesn't provide.
 */
export function siteIconName(appId: string): string {
  return `${desktopId(appId)}-site`;
}

function siteThemeFile(dataHome: string, appId: string, size: number): string {
  return path.join(iconThemeDir(dataHome), `${size}x${size}`, 'apps', `${siteIconName(appId)}.png`);
}

export function hasSiteIcons(dataHome: string, appId: string): boolean {
  return [...ICON_SIZES].some((size) => existsSync(siteThemeFile(dataHome, appId, size)));
}

/**
 * Makes the hicolor site icons match `files` (PNG paths by size): copies new or changed
 * ones and removes sizes the site no longer has. Returns true if anything changed.
 */
export function installSiteIcons(
  dataHome: string,
  appId: string,
  files: ReadonlyMap<number, string>,
): boolean {
  let changed = false;
  for (const size of ICON_SIZES) {
    const dest = siteThemeFile(dataHome, appId, size);
    const src = files.get(size);
    if (src === undefined) {
      if (existsSync(dest)) {
        rmSync(dest, { force: true });
        changed = true;
      }
      continue;
    }
    if (existsSync(dest) && readFileSync(src).equals(readFileSync(dest))) continue;
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    changed = true;
  }
  return changed;
}

/** Key marking a user launcher as a copy of the package's one, made for the site icon. */
const COPY_KEY = 'X-Pwa4linux-Copied-From';

/**
 * Points the app's launcher at the site icon (`useSite`) or back at the regular one.
 * Returns the launcher file if it was written or removed.
 *
 * - A launcher from `pwa4linux install` gets its Icon= changed in place; Exec stays as is.
 * - With only the package's launcher (deb/rpm), a user copy with the site icon is written.
 *   It shadows the package's entry by desktop id, is refreshed from it on every call so
 *   package updates come through, and has TryExec so menus hide it once the package is gone.
 * - Back to the regular icon, the copy is removed and the package's launcher applies again.
 */
export function syncLauncherIcon(
  dataHome: string,
  dataDirs: readonly string[],
  appId: string,
  useSite: boolean,
): string | undefined {
  const file = launcherFile(dataHome, appId);
  const current = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  const isCopy = current !== undefined && desktopEntryValue(current, COPY_KEY) !== undefined;
  const system = systemLauncher(
    dataDirs.filter((dir) => path.resolve(dir) !== path.resolve(dataHome)),
    appId,
  );
  let next: string | null | undefined; // null: remove the file
  if (useSite) {
    if (current !== undefined && !isCopy) {
      next = patchDesktopEntry(current, { Icon: siteIconName(appId) });
    } else if (system !== undefined) {
      const text = readFileSync(system, 'utf8');
      const program = execProgram(desktopEntryValue(text, 'Exec') ?? '');
      next = patchDesktopEntry(text, {
        Icon: siteIconName(appId),
        TryExec: program !== undefined && path.isAbsolute(program) ? program : undefined,
        [COPY_KEY]: system,
      });
    } else {
      next = isCopy ? null : undefined;
    }
  } else if (isCopy) {
    next = null;
  } else if (current !== undefined && desktopEntryValue(current, 'Icon') === siteIconName(appId)) {
    next = patchDesktopEntry(current, { Icon: desktopId(appId) });
  }
  if (next === undefined || next === current) return undefined;
  if (next === null) rmSync(file, { force: true });
  else writeAtomic(file, next);
  return file;
}

export interface SiteIconChanges {
  /** The hicolor site icons changed: refresh the icon cache. */
  icons: boolean;
  /** The launcher was written or removed: refresh the desktop database. */
  launcher: boolean;
}

/**
 * Puts stored site icons (PNG paths by size) into the user's icon theme and points the
 * launcher at them, or with `files` undefined takes both back. Safe to call on every start.
 */
export function applySiteIcons(
  dataHome: string,
  dataDirs: readonly string[],
  appId: string,
  files: ReadonlyMap<number, string> | undefined,
): SiteIconChanges {
  const icons = installSiteIcons(dataHome, appId, files ?? new Map());
  const launcher = syncLauncherIcon(dataHome, dataDirs, appId, files !== undefined) !== undefined;
  return { icons, launcher };
}
