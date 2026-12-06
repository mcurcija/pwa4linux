import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  readSiteIcons,
  removeSiteIcons,
  sameIcons,
  siteIconsDir,
  touchSiteIcons,
  writeSiteIcons,
} from '../src/site-icon-store';

let userData: string;
let dir: string;
beforeEach(() => {
  userData = mkdtempSync(path.join(os.tmpdir(), 'pwa4linux-site-icons-'));
  dir = siteIconsDir(userData);
});
afterEach(() => rmSync(userData, { recursive: true, force: true }));

const meta = { manifestUrl: 'https://app.example.com/manifest.json', fetchedAt: 1000 };
const icons = (...sizes: number[]) =>
  new Map(sizes.map((s) => [s, Buffer.from(`png ${s}`)] as [number, Uint8Array]));

describe('site icon store', () => {
  it('has nothing before the first download', () => {
    expect(readSiteIcons(dir)).toBeUndefined();
  });

  it('writes and reads back a set', () => {
    const written = writeSiteIcons(dir, icons(16, 256), meta);
    expect(readSiteIcons(dir)).toEqual(written);
    expect([...written.files.keys()].sort((a, b) => a - b)).toEqual([16, 256]);
    expect(readFileSync(written.files.get(256)!, 'utf8')).toBe('png 256');
  });

  it('replaces the whole set, dropping sizes the site no longer has', () => {
    writeSiteIcons(dir, icons(16, 256), meta);
    writeSiteIcons(dir, icons(48), { ...meta, fetchedAt: 2000 });
    const stored = readSiteIcons(dir)!;
    expect([...stored.files.keys()]).toEqual([48]);
    expect(stored.meta.fetchedAt).toBe(2000);
    expect(existsSync(`${dir}.new`) || existsSync(`${dir}.old`)).toBe(false);
  });

  it('ignores files that are not hicolor sizes and a broken meta.json', () => {
    writeSiteIcons(dir, icons(48), meta);
    writeFileSync(path.join(dir, '150.png'), 'x');
    expect([...readSiteIcons(dir)!.files.keys()]).toEqual([48]);
    writeFileSync(path.join(dir, 'meta.json'), '{');
    expect(readSiteIcons(dir)).toBeUndefined();
  });

  it('compares a download with the stored set', () => {
    expect(sameIcons(undefined, icons(48))).toBe(false);
    const stored = writeSiteIcons(dir, icons(16, 48), meta);
    expect(sameIcons(stored, icons(16, 48))).toBe(true);
    expect(sameIcons(stored, icons(16))).toBe(false);
    expect(sameIcons(stored, new Map([...icons(16), [48, Buffer.from('new')]]))).toBe(false);
  });

  it('touches meta.json and removes the set', () => {
    writeSiteIcons(dir, icons(48), meta);
    touchSiteIcons(dir, { ...meta, fetchedAt: 9000 });
    expect(readSiteIcons(dir)!.meta.fetchedAt).toBe(9000);
    removeSiteIcons(dir);
    expect(existsSync(dir)).toBe(false);
  });
});
