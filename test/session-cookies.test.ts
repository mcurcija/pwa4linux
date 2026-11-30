import type { Cookie, CookiesSetDetails } from 'electron';
import { describe, expect, it } from 'vitest';
import {
  decideCookieChange,
  PERSIST_DAYS,
  type CookieInfo,
  type CookieSetDetails,
} from '../src/session-cookies';

// Compile-time checks: Electron's cookie goes in, Electron's set details come out.
const fromElectron = (c: Cookie): CookieInfo => c;
const toElectron = (d: CookieSetDetails): CookiesSetDetails => d;
void fromElectron;
void toElectron;

const domains = ['teams.cloud.microsoft', 'login.microsoftonline.com'];
const now = 1_800_000_000.75;
const expiry = 1_800_000_000 + PERSIST_DAYS * 86_400;

const estsauth: CookieInfo = {
  name: 'ESTSAUTH',
  value: 'secret',
  domain: '.login.microsoftonline.com',
  hostOnly: false,
  path: '/',
  secure: true,
  httpOnly: true,
  sameSite: 'no_restriction',
  session: true,
};

describe('decideCookieChange', () => {
  it('persists a session domain cookie with its attributes', () => {
    expect(decideCookieChange(estsauth, 'inserted', false, domains, now)).toEqual({
      kind: 'set',
      details: {
        url: 'https://login.microsoftonline.com/',
        name: 'ESTSAUTH',
        value: 'secret',
        domain: '.login.microsoftonline.com',
        path: '/',
        secure: true,
        httpOnly: true,
        expirationDate: expiry,
        sameSite: 'no_restriction',
      },
    });
  });

  it('leaves out the domain of host-only and __Host- cookies', () => {
    const hostOnly = { ...estsauth, domain: 'teams.cloud.microsoft', hostOnly: true, path: '/v2' };
    const set = decideCookieChange(hostOnly, 'inserted', false, domains, now);
    expect(set).toMatchObject({
      kind: 'set',
      details: { url: 'https://teams.cloud.microsoft/v2', path: '/v2' },
    });
    expect(set?.kind === 'set' && 'domain' in set.details).toBe(false);

    const prefixed = { ...estsauth, name: '__Host-x', hostOnly: undefined };
    const set2 = decideCookieChange(prefixed, 'inserted', false, domains, now);
    expect(set2?.kind === 'set' && 'domain' in set2.details).toBe(false);
  });

  it('treats a dot-less domain without hostOnly as host-only', () => {
    const c = { ...estsauth, domain: 'login.microsoftonline.com', hostOnly: undefined };
    const set = decideCookieChange(c, 'inserted', false, domains, now);
    expect(set?.kind === 'set' && set.details.domain).toBe(undefined);
  });

  it('defaults a missing path and the secure/httpOnly flags', () => {
    const c: CookieInfo = {
      name: 'a',
      value: 'b',
      domain: '.teams.cloud.microsoft',
      sameSite: 'lax',
      session: true,
    };
    expect(decideCookieChange(c, 'inserted', false, domains, now)).toMatchObject({
      kind: 'set',
      details: { url: 'https://teams.cloud.microsoft/', path: '/', secure: false, httpOnly: false },
    });
  });

  it('ignores persistent cookies, so its own copy causes no loop', () => {
    const persisted = { ...estsauth, session: false };
    expect(decideCookieChange(persisted, 'inserted', false, domains, now)).toBeUndefined();
    expect(decideCookieChange(persisted, 'expired-overwrite', true, domains, now)).toBeUndefined();
  });

  it.each([
    '.microsoftonline.com',
    '.evilmicrosoftonline.com',
    'login.microsoftonline.com.evil.net',
    '.',
    '',
    undefined,
  ])('ignores cookies on the domain %s', (domain) => {
    const c = { ...estsauth, domain };
    expect(decideCookieChange(c, 'inserted', false, domains, now)).toBeUndefined();
  });

  it('accepts subdomains of an allowed domain', () => {
    const c = { ...estsauth, domain: '.eu.login.microsoftonline.com' };
    expect(decideCookieChange(c, 'inserted', false, domains, now)).toMatchObject({
      details: { url: 'https://eu.login.microsoftonline.com/' },
    });
  });

  it('does nothing when its own copy overwrites the session cookie', () => {
    expect(decideCookieChange(estsauth, 'overwrite', true, domains, now)).toBeUndefined();
  });

  it.each(['explicit', 'expired-overwrite', 'evicted', 'expired'])(
    'removes the persisted copy when the site removes a session cookie (%s)',
    (cause) => {
      expect(decideCookieChange(estsauth, cause, true, domains, now)).toEqual({
        kind: 'remove',
        url: 'https://login.microsoftonline.com/',
        name: 'ESTSAUTH',
      });
    },
  );
});
