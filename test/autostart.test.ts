import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  autostartFile,
  isAutostartEnabled,
  launchCommand,
  launchPathProblem,
  renderAutostartEntry,
  setAutostart,
  syncAutostart,
} from '../src/autostart';

const dev = {
  execPath: '/repo/node_modules/electron/dist/electron',
  appPath: '/repo',
  isPackaged: false,
};
const app = { appId: 'teams', name: 'Microsoft Teams', icon: '/repo/apps/icons/teams.svg' };

let home: string;
let marker: string;

beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), 'pwa4linux-autostart-'));
  marker = path.join(home, 'pwa4linux', 'teams', 'autostart-applied');
});

afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('launchCommand', () => {
  it('passes the app path in dev runs', () => {
    expect(launchCommand(dev, 'teams')).toEqual([dev.execPath, '/repo', '--app=teams']);
  });

  it('uses the binary alone when packaged', () => {
    const runtime = { ...dev, execPath: '/opt/pwa4linux/pwa4linux', isPackaged: true };
    expect(launchCommand(runtime, 'teams')).toEqual(['/opt/pwa4linux/pwa4linux', '--app=teams']);
  });

  it('prefers the AppImage over its temporary mount', () => {
    const runtime = { ...dev, isPackaged: true, appImage: '/home/me/pwa4linux.AppImage' };
    expect(launchCommand(runtime, 'teams')).toEqual(['/home/me/pwa4linux.AppImage', '--app=teams']);
  });
});

describe('launchPathProblem', () => {
  const packaged = { ...dev, execPath: '/tmp/.mount_pwa4liXYZ/pwa4linux', isPackaged: true };

  it('accepts an AppImage in a stable place', () => {
    const runtime = { ...packaged, appImage: '/home/me/Applications/pwa4linux.AppImage' };
    expect(launchPathProblem(runtime, ['/home/me/tmp'])).toBeUndefined();
  });

  it('flags an AppImage in a temp dir', () => {
    for (const appImage of ['/tmp/a.AppImage', '/run/user/1000/a.AppImage', '/scratch/x/a']) {
      const problem = launchPathProblem({ ...packaged, appImage }, ['/scratch']);
      expect(problem).toMatch(/temporary directory/);
    }
  });

  it('does not treat a sibling with the same prefix as inside', () => {
    expect(launchPathProblem({ ...packaged, appImage: '/tmpfoo/a.AppImage' })).toBeUndefined();
  });

  it('flags a packaged run from an AppImage mount without $APPIMAGE', () => {
    expect(launchPathProblem(packaged)).toMatch(/AppImage mount/);
  });

  it('accepts the deb/rpm install and dev runs', () => {
    expect(launchPathProblem({ ...packaged, execPath: '/opt/pwa4linux/pwa4linux' })).toBe(
      undefined,
    );
    expect(launchPathProblem(dev)).toBeUndefined();
  });
});

describe('renderAutostartEntry', () => {
  it('starts hidden and takes no URL argument', () => {
    const text = renderAutostartEntry(app, dev);
    expect(text).toContain(`Exec=${dev.execPath} /repo --app=teams --hidden\n`);
    expect(text).toContain('StartupWMClass=pwa4linux-teams\n');
    expect(text).not.toContain('%u');
  });
});

describe('setAutostart', () => {
  it('writes and removes ~/.config/autostart/pwa4linux-<id>.desktop', () => {
    const file = autostartFile(home, 'teams');
    expect(file).toBe(path.join(home, 'autostart', 'pwa4linux-teams.desktop'));
    setAutostart(home, true, app, dev);
    expect(isAutostartEnabled(home, 'teams')).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe(renderAutostartEntry(app, dev));
    setAutostart(home, false, app, dev);
    expect(isAutostartEnabled(home, 'teams')).toBe(false);
    setAutostart(home, false, app, dev); // removing twice is fine
  });
});

describe('syncAutostart', () => {
  it('applies autostart: true once, then respects the user switching it off', () => {
    syncAutostart(home, marker, true, app, dev);
    expect(isAutostartEnabled(home, 'teams')).toBe(true);
    expect(existsSync(marker)).toBe(true);
    setAutostart(home, false, app, dev);
    syncAutostart(home, marker, true, app, dev);
    expect(isAutostartEnabled(home, 'teams')).toBe(false);
  });

  it('leaves autostart off when not configured', () => {
    syncAutostart(home, marker, false, app, dev);
    expect(isAutostartEnabled(home, 'teams')).toBe(false);
    expect(existsSync(marker)).toBe(false);
  });

  it('rewrites an existing entry for a moved runtime', () => {
    setAutostart(home, true, app, dev);
    const moved = { ...dev, execPath: '/new/electron', appPath: '/new' };
    syncAutostart(home, marker, false, app, moved);
    expect(readFileSync(autostartFile(home, 'teams'), 'utf8')).toContain('Exec=/new/electron /new');
  });
});
