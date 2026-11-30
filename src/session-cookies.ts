// Pure session cookie persistence (§3.8.1): no electron imports.
//
// Electron drops session cookies (no expiry) on quit, and Microsoft keeps the sign-in
// session (ESTSAUTH) and the MSAL cache key in such cookies. Chrome restores them with
// "Continue where you left off"; here each session cookie on an allowed domain is set again
// with an expiry, so Chromium writes it to the Cookies DB.

import { hostMatches } from './policy/url';

/** How long a persisted session cookie lives unless the site sets it again. */
export const PERSIST_DAYS = 30;

/** The fields of Electron's `Cookie` that are used here. */
export interface CookieInfo {
  name: string;
  value: string;
  domain?: string;
  hostOnly?: boolean;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict';
  session?: boolean;
}

/** Electron's `CookiesSetDetails`. */
export interface CookieSetDetails {
  url: string;
  name: string;
  value: string;
  domain?: string;
  path: string;
  secure?: boolean;
  httpOnly?: boolean;
  expirationDate: number;
  sameSite: CookieInfo['sameSite'];
}

/** What to do after a `cookies.on('changed')` event. */
export type CookieAction =
  { kind: 'set'; details: CookieSetDetails } | { kind: 'remove'; url: string; name: string };

/** The cookie's host without the leading dot of a domain cookie, if it is an allowed one. */
function allowedHost(cookie: CookieInfo, domains: readonly string[]): string | undefined {
  const host = (cookie.domain ?? '').replace(/^\./, '').toLowerCase();
  if (host === '') return undefined;
  return hostMatches(`https://${host}/`, domains) ? host : undefined;
}

function isHostOnly(cookie: CookieInfo): boolean {
  if (cookie.name.startsWith('__Host-')) return true;
  return cookie.hostOnly ?? !(cookie.domain ?? '').startsWith('.');
}

/**
 * Decides what to do with a cookie change.
 *
 * - A session cookie set on an allowed domain is set again, unchanged except for an expiry of
 *   `now + PERSIST_DAYS`. That copy is persistent, so its own event is ignored: no loop.
 * - A session cookie the site removed (anything but an overwrite, which is how our own copy
 *   replaces it) is removed again: our `set` may still be in flight and would otherwise bring
 *   back a cookie the site just deleted, e.g. on sign-out. Calls run in event order.
 *
 * `now` is in seconds since the epoch, like `expirationDate`.
 */
export function decideCookieChange(
  cookie: CookieInfo,
  cause: string,
  removed: boolean,
  domains: readonly string[],
  now: number,
): CookieAction | undefined {
  if (cookie.session !== true) return undefined;
  const host = allowedHost(cookie, domains);
  if (host === undefined) return undefined;
  const path = cookie.path || '/';
  const url = `https://${host}${path.startsWith('/') ? path : '/'}`;

  if (removed) {
    return cause === 'overwrite' ? undefined : { kind: 'remove', url, name: cookie.name };
  }

  const details: CookieSetDetails = {
    url,
    name: cookie.name,
    value: cookie.value,
    path,
    secure: cookie.secure ?? false,
    httpOnly: cookie.httpOnly ?? false,
    expirationDate: Math.floor(now) + PERSIST_DAYS * 24 * 60 * 60,
    sameSite: cookie.sameSite,
  };
  if (!isHostOnly(cookie)) details.domain = cookie.domain;
  return { kind: 'set', details };
}
