// Detects a StatusNotifierItem host (§3.2) without an electron import.
// Uses the `gdbus` CLI from glib2 instead of a D-Bus library (CLAUDE.md "D-Bus").

import { execFile } from 'node:child_process';

/** Asks the SNI watcher whether a host (a panel that draws tray icons) is registered. */
export const GDBUS_ARGS: readonly string[] = [
  'call',
  '--session',
  '--dest',
  'org.kde.StatusNotifierWatcher',
  '--object-path',
  '/StatusNotifierWatcher',
  '--method',
  'org.freedesktop.DBus.Properties.Get',
  'org.kde.StatusNotifierWatcher',
  'IsStatusNotifierHostRegistered',
];

/** Parses gdbus' GVariant text for a boolean property, e.g. `(<true>,)`. */
export function parseGdbusBoolean(stdout: string): boolean | undefined {
  const match = /^\(<(true|false)>,\)$/.exec(stdout.trim());
  return match ? match[1] === 'true' : undefined;
}

/**
 * Resolves true only if an SNI host is known to be running. Any failure (no watcher, no
 * gdbus, timeout) counts as no tray: hiding a window nobody can bring back is worse than
 * quitting on close.
 */
export function detectTrayHost(timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('gdbus', GDBUS_ARGS, { timeout: timeoutMs }, (err, stdout) => {
      resolve(!err && parseGdbusBoolean(stdout) === true);
    });
  });
}
