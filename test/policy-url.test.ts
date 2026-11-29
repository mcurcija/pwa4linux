import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { appConfigSchema } from '../src/config/schema';
import {
  allowedDomains,
  classifyNavigation,
  decideNavigation,
  decideWindowOpen,
  hostMatches,
  isSafeExternal,
} from '../src/policy/url';

const domains = ['teams.microsoft.com', 'login.microsoftonline.com', 'microsoftonline.com'];

describe('hostMatches', () => {
  it.each([
    'https://teams.microsoft.com/v2/',
    'https://TEAMS.microsoft.com/',
    'HTTPS://Teams.Microsoft.com/',
    'https:teams.microsoft.com/',
    'https://teams.microsoft.com./',
    'https://emea.teams.microsoft.com/x',
    'https://login.microsoftonline.com/common/oauth2',
    'http://teams.microsoft.com:8080/',
    'https://user@teams.microsoft.com/',
  ])('matches %s', (url) => {
    expect(hostMatches(url, domains)).toBe(true);
  });

  it.each([
    'https://evilmicrosoftonline.com/',
    'https://microsoftonline.com.evil.net/',
    'https://teams.microsoft.com.evil.net/',
    'https://teams.microsoft.com%2eevil.net/',
    'https://teams-microsoft.com/',
    'https://microsoft.com/',
    'https://teams.microsoft.com@evil.net/',
    'https://evil.net\\@teams.microsoft.com/',
    'https://evil.net/?next=https://teams.microsoft.com/',
    'https://evil.net/#teams.microsoft.com',
    // Cyrillic "о": the parser turns it into punycode, which is not listed.
    'https://teams.micrоsoft.com/',
    'https://127.0.0.1/',
    'https://[::1]/',
    'ftp://teams.microsoft.com/',
    'ws://teams.microsoft.com/',
    'file://teams.microsoft.com/etc/passwd',
    'javascript:alert(1)//teams.microsoft.com',
    'blob:https://teams.microsoft.com/1234',
    'not a url',
    '',
  ])('does not match %j', (url) => {
    expect(hostMatches(url, domains)).toBe(false);
  });

  it('matches an IP host only when listed literally', () => {
    expect(hostMatches('https://10.0.0.5/', ['10.0.0.5'])).toBe(true);
    expect(hostMatches('https://10.0.0.50/', ['10.0.0.5'])).toBe(false);
  });
});

describe('isSafeExternal', () => {
  it.each(['https://example.com', 'http://example.com', 'mailto:a@b.c', 'tel:+491234'])(
    'allows %s',
    (url) => expect(isSafeExternal(url)).toBe(true),
  );

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'file:///etc/passwd',
    'smb://host/share',
    'data:text/html,<script>alert(1)</script>',
    'ms-word:ofe|u|https://x',
    'msteams:/l/chat/0/0',
    'vbscript:x',
    'about:blank',
    '',
  ])('rejects %j', (url) => expect(isSafeExternal(url)).toBe(false));
});

describe('classifyNavigation', () => {
  const allow = ['blah.xaler.de'];

  it('keeps the start host inside the app', () => {
    expect(classifyNavigation('https://blah.xaler.de/page', allow)).toBe('internal');
  });

  it('sends other web links to the default browser', () => {
    expect(classifyNavigation('https://example.com/', allow)).toBe('external');
    expect(classifyNavigation('https://xaler.de/', allow)).toBe('external');
    expect(classifyNavigation('mailto:x@y.z', allow)).toBe('external');
    expect(classifyNavigation('tel:+491234', allow)).toBe('external');
  });

  it.each([
    'file:///etc/passwd',
    'javascript:alert(1)',
    'smb://host/share',
    'data:text/html,hi',
    'msteams:/l/meetup-join/x',
    'about:blank',
    'not a url',
  ])('blocks %s', (url) => {
    expect(classifyNavigation(url, allow)).toBe('blocked');
  });

  it('treats IP and punycode hosts as external unless listed', () => {
    expect(classifyNavigation('https://127.0.0.1/', allow)).toBe('external');
    expect(classifyNavigation('https://xn--blh-xaler-q9a.de/', allow)).toBe('external');
    expect(classifyNavigation('https://bläh.xaler.de/', allow)).toBe('external');
  });

  it('keeps blob URLs of internal pages and blocks all others', () => {
    expect(classifyNavigation('blob:https://blah.xaler.de/9f1c', allow)).toBe('internal');
    expect(classifyNavigation('blob:https://evil.net/9f1c', allow)).toBe('blocked');
    expect(classifyNavigation('blob:null/9f1c', allow)).toBe('blocked');
  });
});

describe('decideWindowOpen', () => {
  it('allows blank popups so the page can navigate them', () => {
    expect(decideWindowOpen('about:blank', domains)).toBe('blank');
    expect(decideWindowOpen('', domains)).toBe('blank');
  });

  it('classifies everything else like a navigation', () => {
    expect(decideWindowOpen('https://teams.microsoft.com/meeting', domains)).toBe('internal');
    expect(decideWindowOpen('https://example.com/', domains)).toBe('external');
    expect(decideWindowOpen('about:blank#x', domains)).toBe('blocked');
    expect(decideWindowOpen('javascript:alert(1)', domains)).toBe('blocked');
  });
});

describe('decideNavigation', () => {
  it('closes a blank popup whose first navigation leaves the app', () => {
    expect(decideNavigation('https://example.com/', domains, true)).toEqual({
      kind: 'external',
      close: true,
    });
    expect(decideNavigation('file:///etc/passwd', domains, true)).toEqual({
      kind: 'blocked',
      close: true,
    });
  });

  it('keeps a blank popup that navigates internally (meeting window, auth popup)', () => {
    expect(decideNavigation('https://login.microsoftonline.com/', domains, true)).toEqual({
      kind: 'internal',
      close: false,
    });
  });

  it('never closes other windows', () => {
    expect(decideNavigation('https://example.com/', domains, false)).toEqual({
      kind: 'external',
      close: false,
    });
    expect(decideNavigation('javascript:alert(1)', domains, false)).toEqual({
      kind: 'blocked',
      close: false,
    });
  });
});

describe('allowedDomains', () => {
  it('combines the start host with internal and auth domains, without duplicates', () => {
    expect(
      allowedDomains({
        startUrl: 'https://Teams.cloud.microsoft/',
        internalDomains: ['teams.cloud.microsoft', 'teams.microsoft.com'],
        authDomains: ['login.microsoftonline.com'],
      }),
    ).toEqual(['teams.cloud.microsoft', 'teams.microsoft.com', 'login.microsoftonline.com']);
  });

  // The bundled configs: sign-in stays in the app, lookalikes and other services do not.
  const bundled = (id: string): string[] => {
    const file = path.join(__dirname, '..', 'apps', `${id}.json`);
    return allowedDomains(appConfigSchema.parse(JSON.parse(readFileSync(file, 'utf8'))));
  };

  it.each([
    ['teams', 'https://teams.cloud.microsoft/v2/', 'internal'],
    ['teams', 'https://teams.microsoft.com/l/meetup-join/19%3ameeting', 'internal'],
    ['teams', 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', 'internal'],
    ['teams', 'https://evilmicrosoftonline.com/', 'external'],
    ['teams', 'https://teams.microsoft.com.evil.net/', 'external'],
    ['teams', 'https://contoso.sharepoint.com/sites/x/doc.docx', 'external'],
    ['teams', 'https://eur01.safelinks.protection.outlook.com/?url=x', 'external'],
    ['outlook', 'https://outlook.office.com/mail/inbox', 'internal'],
    ['outlook', 'https://login.live.com/oauth20_authorize.srf', 'internal'],
    ['outlook', 'https://eur01.safelinks.protection.outlook.com/?url=x', 'external'],
    ['outlook', 'https://outlook.office.com.evil.net/', 'external'],
  ])('%s: %s is %s', (id, url, kind) => {
    expect(classifyNavigation(url, bundled(id))).toBe(kind);
  });
});
