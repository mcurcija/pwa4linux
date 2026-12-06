// Pure icon helpers: no electron imports.

/**
 * A raster file for Electron's nativeImage, which can't load SVG on Linux. An SVG icon is
 * swapped for a PNG next to it (`teams.svg` → `teams.png`). Falls back to `fallback`.
 */
export function rasterIcon(
  icon: string | undefined,
  fallback: string,
  exists: (file: string) => boolean,
): string {
  if (icon === undefined) return fallback;
  const candidate = /\.svg$/i.test(icon) ? icon.replace(/\.svg$/i, '.png') : icon;
  return /\.(png|jpe?g)$/i.test(candidate) && exists(candidate) ? candidate : fallback;
}

/** hicolor sizes that every icon theme index lists. */
export const ICON_SIZES: ReadonlySet<number> = new Set([
  16, 22, 24, 32, 48, 64, 96, 128, 192, 256, 512,
]);

/** Width of a square PNG from its IHDR chunk, or undefined if it isn't one. */
export function squarePngSize(data: Uint8Array): number | undefined {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (data.length < 24 || signature.some((b, i) => data[i] !== b)) return undefined;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (String.fromCharCode(...data.subarray(12, 16)) !== 'IHDR') return undefined;
  const width = view.getUint32(16);
  return width > 0 && width === view.getUint32(20) ? width : undefined;
}
