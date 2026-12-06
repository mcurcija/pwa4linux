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
