import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  installLauncher,
  isLauncherInstalled,
  launcherFile,
  squarePngSize,
  uninstallLauncher,
} from '../src/launchers';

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
