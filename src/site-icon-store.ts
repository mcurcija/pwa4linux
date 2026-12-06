// Downloaded site icons in the app's userData (issue #15): fs only, no electron imports.
//
//   <userData>/site-icons/<n>.png     one per hicolor size the manifest had
//   <userData>/site-icons/meta.json   manifest URL and download time

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { ICON_SIZES } from './icon';
import { parseSiteIconMeta, type SiteIconMeta } from './site-icon';

export interface StoredSiteIcons {
  meta: SiteIconMeta;
  /** Absolute PNG paths by size. */
  files: Map<number, string>;
}

export function siteIconsDir(userData: string): string {
  return path.join(userData, 'site-icons');
}

/** The stored icons, or undefined if there are none or meta.json is unreadable. */
export function readSiteIcons(dir: string): StoredSiteIcons | undefined {
  let meta: SiteIconMeta | undefined;
  try {
    meta = parseSiteIconMeta(JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8')));
  } catch {
    return undefined;
  }
  if (meta === undefined) return undefined;
  const files = new Map<number, string>();
  for (const name of readdirSync(dir)) {
    const m = /^(\d+)\.png$/.exec(name);
    const size = m ? Number(m[1]) : NaN;
    if (ICON_SIZES.has(size)) files.set(size, path.join(dir, name));
  }
  return files.size > 0 ? { meta, files } : undefined;
}

/** True when `icons` has the same sizes and bytes as the stored files. */
export function sameIcons(
  stored: StoredSiteIcons | undefined,
  icons: ReadonlyMap<number, Uint8Array>,
): boolean {
  if (stored === undefined || stored.files.size !== icons.size) return false;
  return [...icons].every(([size, data]) => {
    const file = stored.files.get(size);
    return file !== undefined && Buffer.from(data).equals(readFileSync(file));
  });
}

/**
 * Replaces the stored icons with `icons` in one step: the new set is written next to the
 * old one and renamed into place, so a crash never leaves half a set.
 */
export function writeSiteIcons(
  dir: string,
  icons: ReadonlyMap<number, Uint8Array>,
  meta: SiteIconMeta,
): StoredSiteIcons {
  const next = `${dir}.new`;
  const old = `${dir}.old`;
  rmSync(next, { recursive: true, force: true });
  mkdirSync(next, { recursive: true });
  const files = new Map<number, string>();
  for (const [size, data] of icons) {
    writeFileSync(path.join(next, `${size}.png`), data);
    files.set(size, path.join(dir, `${size}.png`));
  }
  writeFileSync(path.join(next, 'meta.json'), JSON.stringify(meta) + '\n');
  rmSync(old, { recursive: true, force: true });
  if (existsSync(dir)) renameSync(dir, old);
  renameSync(next, dir);
  rmSync(old, { recursive: true, force: true });
  return { meta, files };
}

/** Records a check that found the same icons, so the next one waits the full period. */
export function touchSiteIcons(dir: string, meta: SiteIconMeta): void {
  const file = path.join(dir, 'meta.json');
  writeFileSync(`${file}.tmp`, JSON.stringify(meta) + '\n');
  renameSync(`${file}.tmp`, file);
}

export function removeSiteIcons(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}
