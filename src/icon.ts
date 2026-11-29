// Pure icon file selection: no electron imports.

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
