// Icons from the site's web app manifest (issue #15): no electron imports.
//
// The running app downloads the icons the site publishes, on the user's machine, so the
// repo and the packages never contain them. This module decides which manifest entries to
// download and checks the downloaded bytes; site-icon-fetch.ts does the fetching.

import { ICON_SIZES, squarePngSize } from './icon';

/** Largest icon file accepted; real ones are a few KiB to ~100 KiB. */
export const MAX_ICON_BYTES = 1024 * 1024;

export type IconPurpose = 'any' | 'maskable';

export interface ManifestIcon {
  /** Absolute https: URL. */
  url: string;
  /** Edge length in px: only square sizes are kept. */
  size: number;
  purpose: IconPurpose;
}

/** Extensions that are certainly not PNG, whatever `type` claims. */
const NOT_PNG = /\.(ico|svgz?|jpe?g|gif|webp|avif|bmp)$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Square sizes from a `sizes` value such as "16x16 32x32" ("any" and "WxH" are skipped). */
function squareSizes(sizes: unknown): number[] {
  if (typeof sizes !== 'string') return [];
  return sizes
    .toLowerCase()
    .split(/\s+/)
    .flatMap((token) => {
      const m = /^([1-9]\d{0,4})x([1-9]\d{0,4})$/.exec(token);
      return m && m[1] === m[2] ? [Number(m[1])] : [];
    });
}

/** Purposes we can use. `purpose` defaults to "any"; "monochrome" alone is skipped. */
function purposes(purpose: unknown): IconPurpose[] {
  if (purpose === undefined) return ['any'];
  if (typeof purpose !== 'string') return [];
  const tokens = purpose.toLowerCase().split(/\s+/);
  return (['any', 'maskable'] as const).filter((p) => tokens.includes(p));
}

/**
 * PNG icons listed in a manifest, resolved against the manifest's URL. Keeps only https:
 * entries that are PNG by `type` (or, without `type`, by extension) and square in size.
 * Malformed JSON or entries are skipped, never thrown: a site's manifest is untrusted.
 */
export function parseManifestIcons(text: string, manifestUrl: string): ManifestIcon[] {
  let manifest: unknown;
  try {
    manifest = JSON.parse(text);
  } catch {
    return [];
  }
  if (!isRecord(manifest) || !Array.isArray(manifest.icons)) return [];
  return manifest.icons.flatMap((entry: unknown): ManifestIcon[] => {
    if (!isRecord(entry) || typeof entry.src !== 'string' || entry.src === '') return [];
    let url: URL;
    try {
      url = new URL(entry.src, manifestUrl);
    } catch {
      return [];
    }
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return [];
    if (NOT_PNG.test(url.pathname)) return [];
    const type = typeof entry.type === 'string' ? entry.type.trim().toLowerCase() : undefined;
    if (type !== undefined ? type !== 'image/png' : !/\.png$/i.test(url.pathname)) return [];
    const sizes = squareSizes(entry.sizes);
    return purposes(entry.purpose).flatMap((purpose) =>
      sizes.map((size) => ({ url: url.href, size, purpose })),
    );
  });
}

/**
 * Download plan: for each hicolor size the manifest has, the URLs to try in order (the
 * first that passes `checkIconPng` wins). Only exact sizes, since nothing is rescaled.
 * "any" icons are used when the manifest has any; "maskable" ones only otherwise, because
 * they fill the square with background and Linux shows them uncropped, as tiles.
 */
export function pickIcons(icons: readonly ManifestIcon[]): Map<number, string[]> {
  const usable = icons.some((i) => i.purpose === 'any')
    ? icons.filter((i) => i.purpose === 'any')
    : icons;
  const plan = new Map<number, string[]>();
  for (const size of [...ICON_SIZES].sort((a, b) => a - b)) {
    const urls = [...new Set(usable.filter((i) => i.size === size).map((i) => i.url))];
    if (urls.length > 0) plan.set(size, urls);
  }
  return plan;
}

/** Why downloaded bytes can't be installed as the `size` icon, or undefined if they can. */
export function checkIconPng(data: Uint8Array, size: number): string | undefined {
  if (data.length > MAX_ICON_BYTES) return `larger than ${MAX_ICON_BYTES} bytes`;
  const actual = squarePngSize(data);
  if (actual === undefined) return 'not a square PNG';
  if (actual !== size) return `${actual}x${actual} instead of ${size}x${size}`;
  return undefined;
}

/** How long downloaded icons are used before the manifest is read again. */
export const SITE_ICON_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Largest manifest accepted; Teams' is ~3 KiB. */
export const MAX_MANIFEST_BYTES = 256 * 1024;

/** What `site-icons/meta.json` records about the last download. */
export interface SiteIconMeta {
  manifestUrl: string;
  /** Milliseconds since the epoch. */
  fetchedAt: number;
}

export function parseSiteIconMeta(value: unknown): SiteIconMeta | undefined {
  if (!isRecord(value)) return undefined;
  const { manifestUrl, fetchedAt } = value;
  if (typeof manifestUrl !== 'string' || typeof fetchedAt !== 'number') return undefined;
  if (!Number.isFinite(fetchedAt)) return undefined;
  return { manifestUrl, fetchedAt };
}

/** True when the icons should be downloaded again. A clock set back counts as stale. */
export function isStale(meta: SiteIconMeta | undefined, now: number): boolean {
  if (meta === undefined) return true;
  const age = now - meta.fetchedAt;
  return age < 0 || age >= SITE_ICON_MAX_AGE_MS;
}

/**
 * The manifest URL the page names, if it may be read: https and on one of the app's own
 * domains (not the sign-in hosts), since the manifest decides what gets downloaded.
 */
export function manifestUrlFrom(
  href: unknown,
  domains: readonly string[],
  hostMatches: (url: string, domains: readonly string[]) => boolean,
): string | undefined {
  if (typeof href !== 'string' || href.length > 2048) return undefined;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return undefined;
  return hostMatches(url.href, domains) ? url.href : undefined;
}

/** The size to show where one image is needed (tray, window): 256 px or the nearest. */
export function bestSize(sizes: Iterable<number>, target = 256): number | undefined {
  const list = [...sizes].sort((a, b) => a - b);
  return list.find((s) => s >= target) ?? list[list.length - 1];
}
