import { describe, expect, it } from 'vitest';
import { CliError, parseCli, parseCommand, userArgs } from '../src/cli';

describe('parseCli', () => {
  it('parses --app=<id>', () => {
    expect(parseCli(['electron', '.', '--app=teams'])).toEqual({ appId: 'teams', hidden: false });
  });

  it('parses --app <id>', () => {
    expect(parseCli(['electron', '.', '--app', 'outlook'])).toEqual({
      appId: 'outlook',
      hidden: false,
    });
  });

  it('ignores unrelated arguments such as a protocol URL', () => {
    expect(parseCli(['pwa4linux', '--app=teams', 'msteams:/l/chat'])).toEqual({
      appId: 'teams',
      hidden: false,
    });
  });

  it('parses --hidden', () => {
    expect(parseCli(['pwa4linux', '--app=teams', '--hidden'])).toEqual({
      appId: 'teams',
      hidden: true,
    });
  });

  it('requires --app', () => {
    expect(() => parseCli(['electron', '.'])).toThrow(CliError);
  });

  it.each(['../etc/passwd', 'Teams', '', 'a/b', '-x'])('rejects invalid id %j', (id) => {
    expect(() => parseCli([`--app=${id}`])).toThrow(CliError);
  });
});

describe('userArgs', () => {
  it('drops electron and the app path in dev runs', () => {
    expect(userArgs(['electron', '/repo', 'list'], true)).toEqual(['list']);
  });

  it('drops only the binary when packaged', () => {
    expect(userArgs(['/opt/pwa4linux/pwa4linux', 'list'], false)).toEqual(['list']);
  });
});

describe('parseCommand', () => {
  it('returns undefined when running an app', () => {
    expect(parseCommand(['--app=teams', 'msteams:/l/chat'])).toBeUndefined();
    expect(parseCommand([])).toBeUndefined();
    expect(parseCommand(['msteams:/l/install'])).toBeUndefined();
  });

  it('parses install and uninstall', () => {
    expect(parseCommand(['install', 'teams', 'outlook'])).toEqual({
      kind: 'install',
      apps: ['teams', 'outlook'],
    });
    expect(parseCommand(['install', '--all'])).toEqual({ kind: 'install', apps: 'all' });
    expect(parseCommand(['uninstall', '--all', '--no-sandbox'])).toEqual({
      kind: 'uninstall',
      apps: 'all',
    });
  });

  it('parses list, help and set-default', () => {
    expect(parseCommand(['list'])).toEqual({ kind: 'list' });
    expect(parseCommand(['--help'])).toEqual({ kind: 'help' });
    expect(parseCommand(['set-default', 'outlook', 'MAILTO'])).toEqual({
      kind: 'set-default',
      appId: 'outlook',
      scheme: 'mailto',
    });
    expect(parseCommand(['set-default-mailto', 'outlook'])).toEqual({
      kind: 'set-default',
      appId: 'outlook',
      scheme: 'mailto',
    });
  });

  it.each([
    [['install']],
    [['install', '--all', 'teams']],
    [['install', '../x']],
    [['install', '--al']],
    [['list', 'teams']],
    [['set-default', 'outlook']],
    [['set-default', 'outlook', 'mailto', 'x']],
    [['set-default-mailto']],
    [['uninstall', 'Teams']],
  ])('rejects %j', (args) => {
    expect(() => parseCommand(args)).toThrow(CliError);
  });
});
