import { describe, expect, it } from 'vitest';
import {
  appBadgeValue,
  badgeTooltip,
  domCount,
  launcherCount,
  MAX_COUNT,
  overlayLabel,
  titleCounter,
} from '../src/badge/sources';

describe('titleCounter', () => {
  const teams = titleCounter('^\\((\\d+)\\)');

  it.each([
    ['(3) Chat | Microsoft Teams', 3],
    ['(120) Activity', 120],
    ['Chat | Microsoft Teams', 0],
    ['Chat (3)', 0],
    ['', 0],
  ])('%j → %d', (title, count) => {
    expect(teams(title)).toBe(count);
  });

  it('takes the digits out of a wider group', () => {
    expect(titleCounter('^\\[(.+?)\\]')('[12 new] Inbox')).toBe(12);
    expect(titleCounter('^\\[(.+?)\\]')('[new] Inbox')).toBe(0);
  });

  it('caps huge counts', () => {
    expect(teams('(99999999999999999999) x')).toBe(MAX_COUNT);
  });

  it('treats an unmatched optional group as no badge', () => {
    expect(titleCounter('^(?:\\((\\d+)\\) )?Inbox')('Inbox')).toBe(0);
  });
});

describe('domCount', () => {
  it.each([
    ['5', 5],
    ['99+', 99],
    ['3 unread', 3],
    ['', 0],
    ['none', 0],
    [undefined, 0],
    [42, 0],
  ])('%j → %d', (text, count) => {
    expect(domCount(text)).toBe(count);
  });
});

describe('appBadgeValue', () => {
  it('maps null (no argument) to the flag', () => {
    expect(appBadgeValue(null)).toBe('flag');
  });

  it.each([
    [0, 0],
    [7, 7],
    [2.9, 2],
    [1e20, MAX_COUNT],
  ])('accepts %d', (raw, badge) => {
    expect(appBadgeValue(raw)).toBe(badge);
  });

  it.each([-1, Number.NaN, Infinity, '3', undefined, {}])('rejects %j', (raw) => {
    expect(appBadgeValue(raw)).toBeUndefined();
  });
});

describe('presentation', () => {
  it('clears the launcher count for the flag', () => {
    expect(launcherCount('flag')).toBe(0);
    expect(launcherCount(4)).toBe(4);
  });

  it.each([
    [0, null],
    ['flag', ''],
    [1, '1'],
    [9, '9'],
    [10, '9+'],
    [500, '9+'],
  ] as const)('overlay label for %j is %j', (badge, label) => {
    expect(overlayLabel(badge)).toBe(label);
  });

  it('puts the count in the tooltip', () => {
    expect(badgeTooltip('Microsoft Teams', 3)).toBe('Microsoft Teams: 3 unread');
    expect(badgeTooltip('Microsoft Teams', 'flag')).toBe('Microsoft Teams: new activity');
    expect(badgeTooltip('Microsoft Teams', 0)).toBe('Microsoft Teams');
  });
});
