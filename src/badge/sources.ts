// Pure badge logic (§3.3): no electron imports. The page-facing halves live in
// src/preload.ts (appBadge shim, DOM observer) and badge/install.ts (title).

/**
 * An unread count. 0 means no badge. `'flag'` is `navigator.setAppBadge()` without an
 * argument: "something new" without a number.
 */
export type Badge = number | 'flag';

/** Counts above this are treated as this. Nobody reads a badge of 2^53. */
export const MAX_COUNT = 99_999;

/** Titles longer than this are cut before the regex runs (the title is page-controlled). */
const MAX_TITLE = 1000;

function toCount(digits: string): number {
  const n = Number.parseInt(digits, 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), MAX_COUNT) : 0;
}

/**
 * Builds the `title` source from `badge.pattern`: capture group 1 is the count, and a title
 * that doesn't match means no badge. The schema already checked that the pattern compiles
 * and has a group.
 */
export function titleCounter(pattern: string): (title: string) => number {
  const re = new RegExp(pattern);
  return (title) => {
    const group = re.exec(title.slice(0, MAX_TITLE))?.[1];
    const digits = group === undefined ? undefined : /\d+/.exec(group)?.[0];
    return digits === undefined ? 0 : toCount(digits);
  };
}

/** The `dom` source: the first run of digits in the element's text ("12", "99+", "3 new"). */
export function domCount(text: unknown): number {
  if (typeof text !== 'string') return 0;
  const digits = /\d+/.exec(text.slice(0, MAX_TITLE))?.[0];
  return digits === undefined ? 0 : toCount(digits);
}

/**
 * The `appBadge` source: the argument the preload shim relays from `navigator.setAppBadge`.
 * `null` is the no-argument form. Returns undefined for anything else, so a misbehaving
 * renderer can't push garbage into the badge.
 */
export function appBadgeValue(raw: unknown): Badge | undefined {
  if (raw === null) return 'flag';
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return undefined;
  return Math.min(Math.floor(raw), MAX_COUNT);
}

/**
 * Count for the launcher (`app.setBadgeCount`). The LauncherEntry API has no "flag" state
 * and Electron ignores the flag form on Linux, so a flag clears the number there; the tray
 * overlay shows a dot instead.
 */
export function launcherCount(badge: Badge): number {
  return badge === 'flag' ? 0 : badge;
}

/** Text drawn on the tray icon: null for no badge, '' for a dot, '1'…'9' or '9+'. */
export function overlayLabel(badge: Badge): string | null {
  if (badge === 'flag') return '';
  if (badge <= 0) return null;
  return badge > 9 ? '9+' : String(badge);
}

/** Tray tooltip, e.g. "Microsoft Teams: 3 unread". */
export function badgeTooltip(name: string, badge: Badge): string {
  if (badge === 'flag') return `${name}: new activity`;
  return badge > 0 ? `${name}: ${badge} unread` : name;
}
