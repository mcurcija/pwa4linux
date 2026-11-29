import { ipcMain, type BrowserWindow } from 'electron';
import type { AppConfig } from '../config/schema';
import { appBadgeValue, domCount, launcherCount, titleCounter, type Badge } from './sources';

/** Must match src/preload.ts. */
export const BADGE_CHANNEL = 'pwa4linux:badge';
export const SELECTOR_ARG = '--pwa4linux-badge-selector=';

/** Coalesces bursts (a page re-rendering its title) into one update. */
const COALESCE_MS = 100;

/** `webPreferences.additionalArguments` that tell the preload what to watch. */
export function preloadArguments(config: AppConfig): string[] {
  const { source, selector } = config.badge;
  return source === 'dom' && selector !== undefined
    ? [SELECTOR_ARG + encodeURIComponent(selector)]
    : [];
}

export interface BadgeSinks {
  /** Launcher count (badge/launcher.ts). */
  launcher: (count: number) => void;
  /** Tray overlay and tooltip, when a tray exists. */
  tray?: (badge: Badge) => void;
}

export interface BadgeController {
  /** Sets the badge directly, e.g. from the dev hotkey. The next page update wins. */
  set(badge: Badge): void;
}

/**
 * Feeds the configured source (§3.3) of `win` into the launcher and the tray. Only the
 * main frame of `win` may report; popups and other windows are ignored. With `debug`,
 * every source is logged, which helps find the right one for a new app.
 */
export function installBadge(
  win: BrowserWindow,
  config: AppConfig,
  sinks: BadgeSinks,
  debug: boolean,
): BadgeController {
  const { source, pattern } = config.badge;
  const wc = win.webContents;
  const fromTitle = pattern !== undefined ? titleCounter(pattern) : undefined;

  let current: Badge = 0;
  let pending: Badge | undefined;
  let timer: NodeJS.Timeout | undefined;
  const flush = (): void => {
    timer = undefined;
    const next = pending;
    pending = undefined;
    if (next === undefined || next === current) return;
    current = next;
    sinks.launcher(launcherCount(current));
    sinks.tray?.(current);
  };
  const update = (badge: Badge): void => {
    pending = badge;
    timer ??= setTimeout(flush, COALESCE_MS);
  };

  const log = (kind: string, raw: unknown, badge: Badge | undefined): void => {
    if (!debug) return;
    const used = kind === source ? '' : ' (ignored, badge.source is ' + source + ')';
    const result = badge ?? (kind === 'title' ? 'no badge.pattern' : 'invalid');
    console.log(`pwa4linux: badge ${kind} ${JSON.stringify(raw)} → ${result}${used}`);
  };

  wc.on('page-title-updated', (_event, title) => {
    const count = fromTitle?.(title);
    log('title', title, count);
    if (source === 'title' && count !== undefined) update(count);
  });

  const onMessage = (event: Electron.IpcMainEvent, kind: unknown, raw: unknown): void => {
    if (event.sender !== wc || event.senderFrame !== wc.mainFrame) return;
    if (kind === 'appBadge') {
      const badge = appBadgeValue(raw);
      log(kind, raw, badge);
      if (source === 'appBadge' && badge !== undefined) update(badge);
    } else if (kind === 'dom') {
      const count = domCount(raw);
      log(kind, raw, count);
      if (source === 'dom') update(count);
    }
  };
  ipcMain.on(BADGE_CHANNEL, onMessage);

  win.on('closed', () => {
    ipcMain.off(BADGE_CHANNEL, onMessage);
    clearTimeout(timer);
    sinks.launcher(0);
  });

  return { set: update };
}
