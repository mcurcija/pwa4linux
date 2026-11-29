import { describe, expect, it } from 'vitest';
import { decidePermission, describePermission } from '../src/policy/permissions';

const rules = {
  granted: new Set(['notifications', 'media', 'display-capture']),
  domains: ['teams.cloud.microsoft', 'login.microsoftonline.com'],
};
const teams = 'https://teams.cloud.microsoft/v2/';

describe('decidePermission', () => {
  it('grants a listed permission to an internal page', () => {
    expect(decidePermission('notifications', teams, [teams], rules)).toBe(true);
    expect(decidePermission('media', 'https://teams.cloud.microsoft', [], rules)).toBe(true);
  });

  it('grants internal subdomains and auth domains', () => {
    const sub = 'https://emea.teams.cloud.microsoft/x';
    expect(decidePermission('media', sub, [teams], rules)).toBe(true);
    expect(decidePermission('notifications', 'https://login.microsoftonline.com/', [], rules)).toBe(
      true,
    );
  });

  it.each(['geolocation', 'clipboard-read', 'openExternal', 'unknown', 'hid'])(
    'denies unlisted %s',
    (permission) => {
      expect(decidePermission(permission, teams, [teams], rules)).toBe(false);
    },
  );

  it.each([
    'https://evil.example/',
    'https://teams.cloud.microsoft.evil.net/',
    'https://evilteams.cloud.microsoft/',
    'http://localhost/',
    'file:///etc/passwd',
    'data:text/html,hi',
    'null',
    '',
  ])('denies the requester %s', (requesting) => {
    expect(decidePermission('notifications', requesting, [teams], rules)).toBe(false);
  });

  it('denies an unknown requester', () => {
    expect(decidePermission('notifications', undefined, [teams], rules)).toBe(false);
  });

  it('denies a third-party iframe inside an internal page', () => {
    expect(decidePermission('media', 'https://ads.example/', [teams], rules)).toBe(false);
  });

  it('denies an internal frame inside a foreign page', () => {
    expect(decidePermission('media', teams, ['https://evil.example/'], rules)).toBe(false);
    expect(decidePermission('media', teams, [teams, 'https://evil.example'], rules)).toBe(false);
  });

  it('skips unknown context, e.g. service workers', () => {
    expect(decidePermission('notifications', teams, [undefined, undefined], rules)).toBe(true);
  });

  it('treats an empty top-level URL as not internal', () => {
    expect(decidePermission('notifications', teams, [''], rules)).toBe(false);
  });
});

describe('describePermission', () => {
  it('logs the origin only', () => {
    expect(
      describePermission('request', 'media', 'https://teams.cloud.microsoft/x?token=1', true),
    ).toBe('granted request media for https://teams.cloud.microsoft');
    expect(describePermission('check', 'geolocation', undefined, false)).toBe(
      'denied check geolocation for (unknown origin)',
    );
  });
});
