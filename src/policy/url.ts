// Pure URL policy (§3.1): no electron imports.

import type { AppConfig } from '../config/schema';

const EXTERNAL_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:']);
const INTERNAL_SCHEMES = new Set(['http:', 'https:']);

/** internal: stays in the app. external: default browser. blocked: dropped. */
export type NavigationKind = 'internal' | 'external' | 'blocked';

function parse(rawUrl: string): URL | undefined {
  try {
    return new URL(rawUrl);
  } catch {
    return undefined;
  }
}

/**
 * The allow-list for popups and navigations alike: the startUrl host plus the internal and
 * auth domains. One list for both, or the sign-in redirect would leave the app (§3.1).
 */
export function allowedDomains(
  cfg: Pick<AppConfig, 'startUrl' | 'internalDomains' | 'authDomains'>,
): string[] {
  const start = new URL(cfg.startUrl).hostname.toLowerCase();
  return [...new Set([start, ...cfg.internalDomains, ...cfg.authDomains])];
}

function hostIn(url: URL, domains: readonly string[]): boolean {
  if (!INTERNAL_SCHEMES.has(url.protocol)) return false;
  // `host.` is the same DNS name as `host`; the parser already lowercases and punycodes.
  const host = url.hostname.replace(/\.$/, '');
  if (host === '') return false;
  return domains.some((d) => {
    const domain = d.toLowerCase();
    return host === domain || host.endsWith('.' + domain);
  });
}

/**
 * True if the URL is http(s) and its host equals one of the domains or is a subdomain of one.
 * Never uses includes/endsWith(domain): `evilmicrosoftonline.com` must not match
 * `microsoftonline.com`. IP and punycode hosts only match if they are listed literally.
 */
export function hostMatches(rawUrl: string, domains: readonly string[]): boolean {
  const url = parse(rawUrl);
  return url !== undefined && hostIn(url, domains);
}

/** Only these schemes may be passed to shell.openExternal (Electron security checklist #15). */
export function isSafeExternal(rawUrl: string): boolean {
  const url = parse(rawUrl);
  return url !== undefined && EXTERNAL_SCHEMES.has(url.protocol);
}

/** `window.open()` and `window.open('')` both arrive as about:blank (or an empty string). */
export function isBlank(rawUrl: string): boolean {
  return rawUrl === '' || rawUrl === 'about:blank';
}

/**
 * Internal URLs stay in the app, external ones go to the default browser, the rest is dropped.
 * A `blob:` URL created by an internal page (file previews, downloads) stays internal; the
 * browser could not open it anyway, so any other blob is blocked.
 */
export function classifyNavigation(rawUrl: string, domains: readonly string[]): NavigationKind {
  const url = parse(rawUrl);
  if (!url) return 'blocked';
  if (url.protocol === 'blob:') {
    const origin = parse(url.origin);
    return origin && hostIn(origin, domains) ? 'internal' : 'blocked';
  }
  if (hostIn(url, domains)) return 'internal';
  if (EXTERNAL_SCHEMES.has(url.protocol)) return 'external';
  return 'blocked';
}

/**
 * What to do with `window.open` / `target=_blank`. Blank popups are allowed because Teams and
 * Outlook open them first and navigate them afterwards; `decideNavigation` handles the rest.
 */
export function decideWindowOpen(
  rawUrl: string,
  domains: readonly string[],
): NavigationKind | 'blank' {
  return isBlank(rawUrl) ? 'blank' : classifyNavigation(rawUrl, domains);
}

export interface NavigationDecision {
  kind: NavigationKind;
  /** Close the window: it was a blank popup whose first navigation leaves the app. */
  close: boolean;
}

/**
 * What to do with a main-frame navigation started by the page (`will-navigate`).
 * `blankPopup` is true while the window is a popup that was opened blank and still shows
 * nothing: a forwarder for a link, which is useless once that link goes to the browser.
 */
export function decideNavigation(
  rawUrl: string,
  domains: readonly string[],
  blankPopup: boolean,
): NavigationDecision {
  const kind = classifyNavigation(rawUrl, domains);
  return { kind, close: blankPopup && kind !== 'internal' };
}
