import { describe, expect, it } from 'vitest';
import { stripUaTokens } from '../src/user-agent';

const ua =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'pwa4linux/0.0.1 Chrome/140.0.0.0 Electron/45.5.0 Safari/537.36';

describe('stripUaTokens', () => {
  it('removes the Electron and app tokens', () => {
    expect(stripUaTokens(ua, 'pwa4linux')).toBe(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
        'Chrome/140.0.0.0 Safari/537.36',
    );
  });

  it('treats the app name literally, not as a regex', () => {
    expect(stripUaTokens('A x.y/1 B', 'x.y')).toBe('A B');
    expect(stripUaTokens('A xzy/1 B', 'x.y')).toBe('A xzy/1 B');
  });
});
