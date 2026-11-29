// Launcher (taskbar/dock) badge (§3.3) without an electron import: the caller passes
// app.setBadgeCount in. The forceDbus fallback emits the LauncherEntry signal through the
// `gdbus` CLI instead of a D-Bus library (CLAUDE.md "D-Bus").

import { execFile } from 'node:child_process';

/**
 * `gdbus emit` arguments for `com.canonical.Unity.LauncherEntry.Update`. Docks match the
 * signal by the `application://` URI, which must name the installed .desktop file (§3.4).
 */
export function launcherEntryArgs(desktopFile: string, count: number): string[] {
  const n = Math.max(0, Math.trunc(count));
  return [
    'emit',
    '--session',
    '--object-path',
    '/com/canonical/unity/launcherentry/1',
    '--signal',
    'com.canonical.Unity.LauncherEntry.Update',
    // GVariant text: a string and an a{sv} dict.
    `'application://${desktopFile.replace(/['\\]/g, '')}'`,
    `{'count': <int64 ${n}>, 'count-visible': <${n > 0}>}`,
  ];
}

export interface LauncherBadgeOptions {
  /** `app.setBadgeCount`. Returns false where Electron has no launcher support. */
  setBadgeCount: (count: number) => boolean;
  /** e.g. `pwa4linux-teams.desktop`, the same name as `app.setDesktopName()`. */
  desktopFile: string;
  /** Emit the signal ourselves instead of relying on Electron (config `badge.forceDbus`). */
  forceDbus: boolean;
}

/** Returns a setter for the launcher count. Errors are logged once, never thrown. */
export function launcherBadge({
  setBadgeCount,
  desktopFile,
  forceDbus,
}: LauncherBadgeOptions): (count: number) => void {
  let warned = false;
  const warn = (message: string): void => {
    if (warned) return;
    warned = true;
    console.warn(`pwa4linux: launcher badge: ${message}`);
  };

  if (forceDbus) {
    return (count) => {
      execFile('gdbus', launcherEntryArgs(desktopFile, count), { timeout: 2000 }, (err) => {
        if (err) warn(`gdbus emit failed: ${err.message}`);
      });
    };
  }
  return (count) => {
    if (!setBadgeCount(count)) warn('app.setBadgeCount() is not supported here');
  };
}
