import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigError, listBundledApps, loadAppConfig } from '../src/config/load';

let root: string;
let appsDir: string;
let userDir: string;

function write(dir: string, file: string, data: unknown): void {
  writeFileSync(path.join(dir, file), typeof data === 'string' ? data : JSON.stringify(data));
}

function load(appId = 'demo') {
  return loadAppConfig(appId, { appsDir, userDir, homeDir: root });
}

function loadError(appId = 'demo'): string {
  try {
    load(appId);
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError);
    return (err as Error).message;
  }
  throw new Error('expected a ConfigError');
}

const demo = {
  id: 'demo',
  name: 'Demo',
  startUrl: 'https://app.example.com/',
  internalDomains: ['app.example.com'],
  authDomains: ['login.example.com'],
  badge: { source: 'title', pattern: '^\\((\\d+)\\)' },
};

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'pwa4linux-config-'));
  appsDir = path.join(root, 'apps');
  userDir = path.join(root, '.config', 'pwa4linux');
  mkdirSync(appsDir);
  mkdirSync(userDir, { recursive: true });
  write(appsDir, 'demo.json', demo);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('defaults', () => {
  it('fills in everything a minimal config leaves out', () => {
    write(appsDir, 'mini.json', { id: 'mini', name: 'Mini', startUrl: 'https://mini.example/' });
    const { config, sources } = load('mini');
    expect(sources).toEqual(['apps/mini.json']);
    expect(config).toEqual({
      id: 'mini',
      name: 'Mini',
      startUrl: 'https://mini.example/',
      internalDomains: [],
      authDomains: [],
      userAgent: { stripTokens: true, override: null },
      permissions: ['notifications'],
      window: { width: 1280, height: 800, minWidth: 800, minHeight: 600, rememberSize: true },
      tray: { enabled: true, closeToTray: true, startInTray: false },
      badge: { source: 'appBadge', trayOverlay: true, forceDbus: false },
      protocols: [],
      autostart: false,
      persistSessionCookies: false,
      siteIcon: false,
      demo: false,
    });
  });

  it('keeps nested defaults when only one nested key is set', () => {
    write(appsDir, 'demo.json', { ...demo, tray: { startInTray: true } });
    expect(load().config.tray).toEqual({ enabled: true, closeToTray: true, startInTray: true });
  });
});

describe('merge precedence', () => {
  it('per-app user file beats defaults.json, which beats the bundled config', () => {
    write(userDir, 'defaults.json', {
      tray: { closeToTray: false, startInTray: true },
      autostart: true,
    });
    write(userDir, 'demo.json', { tray: { startInTray: false } });
    const { config, sources } = load();
    expect(config.tray).toEqual({ enabled: true, closeToTray: false, startInTray: false });
    expect(config.autostart).toBe(true);
    expect(sources).toEqual([
      'apps/demo.json',
      path.join('~', '.config', 'pwa4linux', 'defaults.json'),
      path.join('~', '.config', 'pwa4linux', 'demo.json'),
    ]);
  });

  it('appends domain lists across layers, lowercased and deduplicated', () => {
    write(userDir, 'defaults.json', { authDomains: ['oidc.silverfort.com'] });
    write(userDir, 'demo.json', { authDomains: ['OIDC.silverfort.com', 'idp.example.org'] });
    expect(load().config.authDomains).toEqual([
      'login.example.com',
      'oidc.silverfort.com',
      'idp.example.org',
    ]);
  });

  it('replaces other arrays', () => {
    write(appsDir, 'demo.json', { ...demo, permissions: ['notifications', 'media'] });
    write(userDir, 'demo.json', { permissions: ['notifications'] });
    expect(load().config.permissions).toEqual(['notifications']);
  });

  it('lets a user switch the badge source although the bundled pattern is still merged in', () => {
    write(userDir, 'demo.json', { badge: { source: 'dom', selector: '.unread' } });
    expect(load().config.badge).toMatchObject({ source: 'dom', selector: '.unread' });
  });

  it('lets null replace a value', () => {
    write(appsDir, 'demo.json', { ...demo, userAgent: { override: 'Mozilla/5.0 Edge' } });
    write(userDir, 'demo.json', { userAgent: { override: null } });
    expect(load().config.userAgent.override).toBeNull();
  });

  it('does not touch Object.prototype through a __proto__ key', () => {
    write(userDir, 'demo.json', '{"__proto__": {"polluted": true}}');
    expect(loadError()).toMatch(/demo\.json: __proto__: unknown key/);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('errors name the file and key', () => {
  it('invalid regex', () => {
    write(appsDir, 'demo.json', { ...demo, badge: { source: 'title', pattern: '^((\\d+)' } });
    expect(loadError()).toBe('apps/demo.json: badge.pattern: invalid regex: Unterminated group');
  });

  it('regex without a capture group', () => {
    write(userDir, 'demo.json', { badge: { pattern: '^\\d+' } });
    expect(loadError()).toMatch(
      /^~\/\.config\/pwa4linux\/demo\.json: badge\.pattern: needs a capture group/,
    );
  });

  it('title source without a pattern', () => {
    write(appsDir, 'demo.json', { ...demo, badge: { source: 'title' } });
    expect(loadError()).toBe('apps/demo.json: badge.pattern: required when source is "title"');
  });

  it('attributes a bad domain to the layer that added it', () => {
    write(userDir, 'defaults.json', {
      authDomains: ['ok.example.com', 'https://idp.example.com/'],
    });
    expect(loadError()).toMatch(
      /^~\/\.config\/pwa4linux\/defaults\.json: authDomains\[2\]: expected a host name/,
    );
  });

  it.each(['com', '*.example.com', 'example.com/path', 'exa mple.com'])(
    'rejects domain %j',
    (d) => {
      write(appsDir, 'demo.json', { ...demo, internalDomains: [d] });
      expect(loadError()).toMatch(/internalDomains\[0\]: expected a host name/);
    },
  );

  it('unknown keys, one line each', () => {
    write(userDir, 'demo.json', { tray: { closeToTay: true }, bagde: {} });
    expect(loadError().split('\n').sort()).toEqual([
      '~/.config/pwa4linux/demo.json: bagde: unknown key',
      '~/.config/pwa4linux/demo.json: tray.closeToTay: unknown key',
    ]);
  });

  it('wrong types', () => {
    write(userDir, 'demo.json', { window: { width: '1280' }, permissions: ['notification'] });
    const message = loadError();
    expect(message).toMatch(/demo\.json: window\.width: /);
    expect(message).toMatch(/demo\.json: permissions\[0\]: /);
  });

  it('missing required keys point at the bundled file', () => {
    write(appsDir, 'demo.json', { id: 'demo', startUrl: 'https://app.example.com/' });
    expect(loadError()).toMatch(/^apps\/demo\.json: name: /);
  });

  it('non-http start URL', () => {
    write(appsDir, 'demo.json', { ...demo, startUrl: 'file:///etc/passwd' });
    expect(loadError()).toBe('apps/demo.json: startUrl: expected an http(s) URL');
  });

  it('window smaller than its minimum', () => {
    write(userDir, 'demo.json', { window: { width: 640 } });
    expect(loadError()).toBe('~/.config/pwa4linux/demo.json: window.width: smaller than minWidth');
  });

  it('id that does not match the file name', () => {
    write(userDir, 'demo.json', { id: 'other' });
    expect(loadError()).toBe('~/.config/pwa4linux/demo.json: id: must be "demo" (the file name)');
  });

  it('app-specific keys in defaults.json', () => {
    write(userDir, 'defaults.json', { startUrl: 'https://x.example/', tray: { enabled: false } });
    expect(loadError()).toBe(
      '~/.config/pwa4linux/defaults.json: startUrl: app-specific, set it in <id>.json',
    );
  });

  it('malformed JSON', () => {
    write(userDir, 'demo.json', '{ "tray": ');
    expect(loadError()).toMatch(/^~\/\.config\/pwa4linux\/demo\.json: /);
  });

  it('a JSON value that is not an object', () => {
    write(userDir, 'demo.json', '[]');
    expect(loadError()).toBe('~/.config/pwa4linux/demo.json: expected a JSON object');
  });
});

describe('unknown app id', () => {
  it('lists the known apps', () => {
    write(appsDir, 'other.json', demo);
    write(appsDir, 'schema.json', {});
    expect(loadError('nope')).toBe(
      'Unknown app "nope": there is no apps/nope.json. Known apps: demo, other',
    );
  });

  it('ignores a user file for an app that is not bundled', () => {
    write(userDir, 'nope.json', { ...demo, id: 'nope' });
    expect(loadError('nope')).toMatch(/^Unknown app "nope"/);
  });

  it('rejects ids that would escape the directory', () => {
    expect(loadError('../demo')).toBe('Invalid app id "../demo"');
  });
});

describe('icon', () => {
  it('resolves a relative path against the file that sets it', () => {
    write(appsDir, 'demo.json', { ...demo, icon: 'icons/demo.svg' });
    expect(load().config.icon).toBe(path.join(appsDir, 'icons', 'demo.svg'));
    write(userDir, 'demo.json', { icon: 'my.png' });
    expect(load().config.icon).toBe(path.join(userDir, 'my.png'));
  });
});

describe('bundled configs', () => {
  const repoApps = path.resolve(__dirname, '..', 'apps');

  it.each(listBundledApps(repoApps))('apps/%s.json is valid', (id) => {
    const empty = mkdtempSync(path.join(os.tmpdir(), 'pwa4linux-empty-'));
    try {
      expect(loadAppConfig(id, { appsDir: repoApps, userDir: empty }).config.id).toBe(id);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe('without a user dir', () => {
  it('loads only the bundled config, as packaging does', () => {
    write(userDir, 'defaults.json', { authDomains: ['idp.example.com'] });
    write(userDir, 'demo.json', { name: 'Mine' });
    const { config, sources } = loadAppConfig('demo', { appsDir, userDir: undefined });
    expect(sources).toEqual(['apps/demo.json']);
    expect(config.authDomains).not.toContain('idp.example.com');
    expect(config.name).not.toBe('Mine');
  });
});
