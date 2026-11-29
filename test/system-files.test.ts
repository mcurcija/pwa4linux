import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SYSTEM_EXEC_PATH, writeSystemFiles } from '../src/system-files';

const repoApps = path.resolve(__dirname, '..', 'apps');

let shareDir: string;
beforeEach(() => {
  shareDir = path.join(mkdtempSync(path.join(os.tmpdir(), 'pwa4linux-system-')), 'share');
});
afterEach(() => rmSync(path.dirname(shareDir), { recursive: true, force: true }));

describe('writeSystemFiles', () => {
  it('writes launchers and icons for the bundled non-demo apps', () => {
    const { apps, files } = writeSystemFiles(shareDir, repoApps);
    expect(apps).toEqual(['outlook', 'teams']);
    expect(files.map((f) => path.relative(shareDir, f)).sort()).toEqual([
      'applications/pwa4linux-outlook.desktop',
      'applications/pwa4linux-teams.desktop',
      'icons/hicolor/256x256/apps/pwa4linux-outlook.png',
      'icons/hicolor/256x256/apps/pwa4linux-teams.png',
      'icons/hicolor/scalable/apps/pwa4linux-outlook.svg',
      'icons/hicolor/scalable/apps/pwa4linux-teams.svg',
    ]);
    const teams = readFileSync(path.join(shareDir, 'applications/pwa4linux-teams.desktop'), 'utf8');
    expect(teams).toContain(`Exec=${SYSTEM_EXEC_PATH} --app=teams %u\n`);
    expect(teams).toContain('Icon=pwa4linux-teams\n');
    expect(teams).toContain('MimeType=x-scheme-handler/msteams;\n');
    expect(teams).not.toContain(repoApps);
  });

  it('starts from an empty directory', () => {
    writeSystemFiles(shareDir, repoApps);
    const stale = path.join(shareDir, 'applications', 'pwa4linux-gone.desktop');
    writeFileSync(stale, '');
    writeSystemFiles(shareDir, repoApps);
    expect(existsSync(stale)).toBe(false);
  });
});
