// System-wide launchers for the deb/rpm packages (Phase 8): no electron imports.
//
// At build time this writes the same files `pwa4linux install --all` writes for a user, but
// into a staging `share/` directory that the packages map to /usr/share:
//
//   <shareDir>/applications/pwa4linux-<id>.desktop
//   <shareDir>/icons/hicolor/{scalable,256x256}/apps/pwa4linux-<id>.{svg,png}
//
// The package manager then owns these files, so removing the package removes them too.
// Demo apps are skipped, like `install --all`. User overrides are never read: the
// packager's own ~/.config/pwa4linux must not end up in a package.

import { rmSync } from 'node:fs';
import { listBundledApps, loadAppConfig } from './config/load';
import { appIcon, installLauncher } from './launchers';

/**
 * Where the packages install the runtime: electron-builder's `/opt/<productName>`, with
 * `linux.executableName`. packaging/electron-builder.config.js must agree.
 */
export const SYSTEM_EXEC_PATH = '/opt/pwa4linux/pwa4linux';

export interface SystemFilesResult {
  /** App ids that got a launcher. */
  apps: string[];
  files: string[];
}

/** Recreates `shareDir` with launchers and icons for every non-demo bundled app. */
export function writeSystemFiles(
  shareDir: string,
  appsDir: string,
  execPath: string = SYSTEM_EXEC_PATH,
): SystemFilesResult {
  rmSync(shareDir, { recursive: true, force: true });
  const runtime = { execPath, appPath: '', isPackaged: true };
  const result: SystemFilesResult = { apps: [], files: [] };
  for (const id of listBundledApps(appsDir)) {
    // A broken bundled config must fail the build, so errors propagate.
    const { config } = loadAppConfig(id, { appsDir, userDir: undefined });
    if (config.demo) continue;
    const { desktopFile, icons } = installLauncher(
      shareDir,
      {
        appId: config.id,
        name: config.name,
        icon: appIcon(config.icon, appsDir),
        schemes: config.protocols.map((p) => p.scheme),
      },
      runtime,
    );
    if (icons.length === 0) {
      // Icon= would be a path into the build machine's checkout.
      throw new Error(`${id}: the icon needs an SVG or a square PNG of a standard size`);
    }
    result.apps.push(config.id);
    result.files.push(desktopFile, ...icons);
  }
  return result;
}
