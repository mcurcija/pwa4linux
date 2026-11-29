import { describe, expect, it } from 'vitest';
import { classifyNavigation, hostMatches, isSafeExternal } from '../src/policy/url';

const domains = ['teams.microsoft.com', 'login.microsoftonline.com', 'microsoftonline.com'];

describe('hostMatches', () => {
  it.each([
    'https://teams.microsoft.com/v2/',
    'https://TEAMS.microsoft.com/',
    'https://emea.teams.microsoft.com/x',
    'https://login.microsoftonline.com/common/oauth2',
    'http://teams.microsoft.com:8080/',
  ])('matches %s', (url) => {
    expect(hostMatches(url, domains)).toBe(true);
  });

  it.each([
    'https://evilmicrosoftonline.com/',
    'https://teams.microsoft.com.evil.net/',
    'https://microsoft.com/',
    'https://teams.microsoft.com@evil.net/',
    'file://teams.microsoft.com/etc/passwd',
    'javascript:alert(1)//teams.microsoft.com',
    'not a url',
  ])('does not match %s', (url) => {
    expect(hostMatches(url, domains)).toBe(false);
  });
});

describe('isSafeExternal', () => {
  it.each(['https://example.com', 'http://example.com', 'mailto:a@b.c', 'tel:+491234'])(
    'allows %s',
    (url) => expect(isSafeExternal(url)).toBe(true),
  );

  it.each([
    'javascript:alert(1)',
    'file:///etc/passwd',
    'smb://host/share',
    'ms-word:ofe|u|https://x',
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
  });

  it('blocks dangerous schemes', () => {
    expect(classifyNavigation('file:///etc/passwd', allow)).toBe('blocked');
    expect(classifyNavigation('javascript:alert(1)', allow)).toBe('blocked');
  });

  it('treats IP and punycode hosts as external unless listed', () => {
    expect(classifyNavigation('https://127.0.0.1/', allow)).toBe('external');
    expect(classifyNavigation('https://xn--blh-xaler-q9a.de/', allow)).toBe('external');
  });
});
