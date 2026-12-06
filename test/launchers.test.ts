import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applySiteIcons,
  hasSiteIcons,
  hasThemedIcon,
  installLauncher,
  isLauncherInstalled,
  launcherFile,
  siteIconName,
  syncLauncherIcon,
  systemDataDirs,
  systemLauncher,
  uninstallLauncher,
  userDataHome,
} from '../src/launchers';
import { squarePngSize } from '../src/icon';

const repoIcons = path.resolve(__dirname, '..', 'apps', 'icons');
const runtime = { execPath: '/opt/pwa4linux/pwa4linux', appPath: '/opt/x', isPackaged: true };

let dataHome: string;
beforeEach(() => {
  dataHome = mkdtempSync(path.join(os.tmpdir(), 'pwa4linux-launchers-'));
});
afterEach(() => rmSync(dataHome, { recursive: true, force: true }));

function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

describe('squarePngSize', () => {
  it('reads the bundled 256 px icon', () => {
    expect(squarePngSize(readFileSync(path.join(repoIcons, 'teams.png')))).toBe(256);
  });

  it('rejects non-square and non-PNG data', () => {
    expect(squarePngSize(png(256, 128))).toBeUndefined();
    expect(squarePngSize(Buffer.from('<svg/>'))).toBeUndefined();
  });
});

describe('installLauncher', () => {
  it('writes the entry and both icon files into hicolor', () => {
    const app = {
      appId: 'teams',
      name: 'Microsoft Teams',
      icon: path.join(repoIcons, 'teams.svg'),
      schemes: ['msteams'],
    };
    const result = installLauncher(dataHome, app, runtime);
    const text = readFileSync(result.desktopFile, 'utf8');
    expect(result.desktopFile).toBe(path.join(dataHome, 'applications', 'pwa4linux-teams.desktop'));
    expect(text).toContain('Exec=/opt/pwa4linux/pwa4linux --app=teams %u\n');
    expect(text).toContain('Icon=pwa4linux-teams\n');
    expect(text).toContain('MimeType=x-scheme-handler/msteams;\n');
    expect(result.icons.map((f) => path.relative(dataHome, f)).sort()).toEqual([
      'icons/hicolor/256x256/apps/pwa4linux-teams.png',
      'icons/hicolor/scalable/apps/pwa4linux-teams.svg',
    ]);
    expect(isLauncherInstalled(dataHome, 'teams')).toBe(true);
  });

  it('falls back to the icon path for an odd-sized PNG', () => {
    const dir = path.join(dataHome, 'src');
    mkdirSync(dir);
    const icon = path.join(dir, 'odd.png');
    writeFileSync(icon, png(100, 100));
    const result = installLauncher(dataHome, { appId: 'x', name: 'X', icon, schemes: [] }, runtime);
    expect(result.icons).toEqual([]);
    expect(readFileSync(result.desktopFile, 'utf8')).toContain(`Icon=${icon}\n`);
  });
});

describe('uninstallLauncher', () => {
  it('removes the entry and every icon size, and only those', () => {
    const icon = path.join(repoIcons, 'outlook.svg');
    installLauncher(dataHome, { appId: 'outlook', name: 'O', icon, schemes: [] }, runtime);
    installLauncher(dataHome, { appId: 'teams', name: 'T', icon, schemes: [] }, runtime);
    expect(uninstallLauncher(dataHome, 'outlook')).toHaveLength(3);
    expect(existsSync(launcherFile(dataHome, 'outlook'))).toBe(false);
    expect(isLauncherInstalled(dataHome, 'teams')).toBe(true);
    expect(uninstallLauncher(dataHome, 'outlook')).toEqual([]);
  });
});

describe('data dirs', () => {
  it('reads $XDG_DATA_HOME and $XDG_DATA_DIRS with the spec defaults', () => {
    expect(userDataHome({}, '/home/me')).toBe('/home/me/.local/share');
    expect(userDataHome({ XDG_DATA_HOME: 'rel' }, '/home/me')).toBe('/home/me/.local/share');
    expect(userDataHome({ XDG_DATA_HOME: '/d' }, '/home/me')).toBe('/d');
    expect(systemDataDirs({})).toEqual(['/usr/local/share', '/usr/share']);
    expect(systemDataDirs({ XDG_DATA_DIRS: '/a::rel:/b' })).toEqual(['/a', '/b']);
  });

  it('finds a system launcher and a themed icon', () => {
    const app = {
      appId: 'teams',
      name: 'Teams',
      icon: path.join(repoIcons, 'teams.svg'),
      schemes: [],
    };
    const other = path.join(dataHome, 'other');
    expect(systemLauncher([other, dataHome], 'teams')).toBeUndefined();
    expect(hasThemedIcon([other, dataHome], 'teams')).toBe(false);
    installLauncher(dataHome, app, runtime);
    expect(systemLauncher([other, dataHome], 'teams')).toBe(launcherFile(dataHome, 'teams'));
    expect(hasThemedIcon([other, dataHome], 'teams')).toBe(true);
    expect(hasThemedIcon([other, dataHome], 'outlook')).toBe(false);
  });
});

describe('site icons', () => {
  const systemExec = '/opt/pwa4linux/pwa4linux';
  let system: string;
  let files: Map<number, string>;
  const theme = (size: number) =>
    path.join(dataHome, 'icons', 'hicolor', `${size}x${size}`, 'apps', 'pwa4linux-teams-site.png');
  const teams = {
    appId: 'teams',
    name: 'Microsoft Teams',
    icon: path.join(repoIcons, 'teams.svg'),
    schemes: ['msteams'],
  };

  beforeEach(() => {
    // The package's launcher, as system-files.ts writes it.
    system = path.join(dataHome, 'usr');
    installLauncher(system, teams, { execPath: systemExec, appPath: '', isPackaged: true });
    const store = path.join(dataHome, 'store');
    mkdirSync(store);
    files = new Map(
      [48, 256].map((size) => {
        const file = path.join(store, `${size}.png`);
        writeFileSync(file, png(size, size));
        return [size, file] as [number, string];
      }),
    );
  });

  it('installs the PNGs under their own name and removes sizes that went away', () => {
    expect(applySiteIcons(dataHome, [system], 'teams', files).icons).toBe(true);
    expect(existsSync(theme(48)) && existsSync(theme(256))).toBe(true);
    expect(hasSiteIcons(dataHome, 'teams')).toBe(true);
    expect(applySiteIcons(dataHome, [system], 'teams', files)).toEqual({
      icons: false,
      launcher: false,
    });
    files.delete(48);
    expect(applySiteIcons(dataHome, [system], 'teams', files).icons).toBe(true);
    expect(existsSync(theme(48))).toBe(false);
  });

  it('copies the package launcher with the site icon, and removes the copy again', () => {
    expect(applySiteIcons(dataHome, [system], 'teams', files).launcher).toBe(true);
    const text = readFileSync(launcherFile(dataHome, 'teams'), 'utf8');
    expect(text).toContain(`Icon=${siteIconName('teams')}\n`);
    expect(text).toContain(`Exec=${systemExec} --app=teams %u\n`);
    expect(text).toContain(`TryExec=${systemExec}\n`);
    expect(text).toContain(`X-Pwa4linux-Copied-From=${launcherFile(system, 'teams')}\n`);
    expect(text).toContain('MimeType=x-scheme-handler/msteams;\n');

    expect(applySiteIcons(dataHome, [system], 'teams', undefined)).toEqual({
      icons: true,
      launcher: true,
    });
    expect(isLauncherInstalled(dataHome, 'teams')).toBe(false);
    expect(hasSiteIcons(dataHome, 'teams')).toBe(false);
  });

  it('refreshes the copy from the package launcher', () => {
    applySiteIcons(dataHome, [system], 'teams', files);
    const pkg = launcherFile(system, 'teams');
    writeFileSync(pkg, readFileSync(pkg, 'utf8').replace('Name=Microsoft Teams', 'Name=Teams 2'));
    expect(syncLauncherIcon(dataHome, [system], 'teams', true)).toBe(
      launcherFile(dataHome, 'teams'),
    );
    expect(readFileSync(launcherFile(dataHome, 'teams'), 'utf8')).toContain('Name=Teams 2\n');
    expect(syncLauncherIcon(dataHome, [system], 'teams', true)).toBeUndefined();
  });

  it('changes only Icon= of a launcher from pwa4linux install', () => {
    const devRuntime = { execPath: '/dev/electron', appPath: '/dev/repo', isPackaged: false };
    installLauncher(dataHome, teams, devRuntime);
    const before = readFileSync(launcherFile(dataHome, 'teams'), 'utf8');
    applySiteIcons(dataHome, [system], 'teams', files);
    const after = readFileSync(launcherFile(dataHome, 'teams'), 'utf8');
    expect(after).toBe(before.replace('Icon=pwa4linux-teams\n', 'Icon=pwa4linux-teams-site\n'));

    applySiteIcons(dataHome, [system], 'teams', undefined);
    expect(readFileSync(launcherFile(dataHome, 'teams'), 'utf8')).toBe(before);
  });

  it('makes pwa4linux install use the site icon once it is there', () => {
    applySiteIcons(dataHome, [], 'teams', files);
    installLauncher(dataHome, teams, runtime);
    expect(readFileSync(launcherFile(dataHome, 'teams'), 'utf8')).toContain(
      'Icon=pwa4linux-teams-site\n',
    );
  });

  it('does nothing without any launcher, and uninstall removes the site icons', () => {
    expect(applySiteIcons(dataHome, [], 'teams', files).launcher).toBe(false);
    expect(isLauncherInstalled(dataHome, 'teams')).toBe(false);
    installLauncher(dataHome, teams, runtime);
    uninstallLauncher(dataHome, 'teams');
    expect(hasSiteIcons(dataHome, 'teams')).toBe(false);
  });
});
