import { describe, expect, it } from 'vitest';
import { CliError, parseCli } from '../src/cli';

describe('parseCli', () => {
  it('parses --app=<id>', () => {
    expect(parseCli(['electron', '.', '--app=teams'])).toEqual({ appId: 'teams' });
  });

  it('parses --app <id>', () => {
    expect(parseCli(['electron', '.', '--app', 'outlook'])).toEqual({ appId: 'outlook' });
  });

  it('ignores unrelated arguments such as a protocol URL', () => {
    expect(parseCli(['pwa4linux', '--app=teams', 'msteams:/l/chat'])).toEqual({ appId: 'teams' });
  });

  it('requires --app', () => {
    expect(() => parseCli(['electron', '.'])).toThrow(CliError);
  });

  it.each(['../etc/passwd', 'Teams', '', 'a/b', '-x'])('rejects invalid id %j', (id) => {
    expect(() => parseCli([`--app=${id}`])).toThrow(CliError);
  });
});
