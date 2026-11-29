// Pure tray-overlay rendering (§3.3): no electron imports, no canvas, no font files.
// Works on the raw bitmap of nativeImage.toBitmap(): 4 bytes per pixel, B G R A on Linux
// (Skia's N32 order on little-endian), alpha premultiplied.

// 5×7 glyphs, one string per row, '#' = ink.
const GLYPHS: Record<string, readonly string[]> = {
  '0': [' ### ', '#   #', '#  ##', '# # #', '##  #', '#   #', ' ### '],
  '1': ['  #  ', ' ##  ', '  #  ', '  #  ', '  #  ', '  #  ', ' ### '],
  '2': [' ### ', '#   #', '    #', '   # ', '  #  ', ' #   ', '#####'],
  '3': ['#####', '   # ', '  #  ', '   # ', '    #', '#   #', ' ### '],
  '4': ['   # ', '  ## ', ' # # ', '#  # ', '#####', '   # ', '   # '],
  '5': ['#####', '#    ', '#### ', '    #', '    #', '#   #', ' ### '],
  '6': ['  ## ', ' #   ', '#    ', '#### ', '#   #', '#   #', ' ### '],
  '7': ['#####', '    #', '   # ', '  #  ', ' #   ', ' #   ', ' #   '],
  '8': [' ### ', '#   #', '#   #', ' ### ', '#   #', '#   #', ' ### '],
  '9': [' ### ', '#   #', '#   #', ' ####', '    #', '   # ', ' ##  '],
  '+': ['     ', '  #  ', '  #  ', '#####', '  #  ', '  #  ', '     '],
};
const GLYPH_W = 5;
const GLYPH_H = 7;
/** Space between glyphs, in glyph cells. */
const GLYPH_GAP = 1;

/** Badge red and ink white as [r, g, b]. */
const RED: readonly [number, number, number] = [0xd9, 0x30, 0x25];
const WHITE: readonly [number, number, number] = [0xff, 0xff, 0xff];

/** Subsamples per axis for anti-aliasing. */
const SS = 4;

type Shape = (x: number, y: number) => boolean;

/** Paints `color` where `inside` holds, with coverage-based anti-aliasing, src-over. */
function fill(
  px: Uint8Array,
  width: number,
  box: { x0: number; y0: number; x1: number; y1: number },
  color: readonly [number, number, number],
  inside: Shape,
): void {
  const height = px.length / 4 / width;
  const x0 = Math.max(0, Math.floor(box.x0));
  const y0 = Math.max(0, Math.floor(box.y0));
  const x1 = Math.min(width, Math.ceil(box.x1));
  const y1 = Math.min(height, Math.ceil(box.y1));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      let hits = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          if (inside(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS)) hits++;
        }
      }
      if (hits === 0) continue;
      const a = hits / (SS * SS);
      const i = (y * width + x) * 4;
      // Premultiplied src-over: out = src·a + dst·(1 − a), alpha included.
      px[i] = Math.round(color[2] * a + px[i]! * (1 - a));
      px[i + 1] = Math.round(color[1] * a + px[i + 1]! * (1 - a));
      px[i + 2] = Math.round(color[0] * a + px[i + 2]! * (1 - a));
      px[i + 3] = Math.round(255 * a + px[i + 3]! * (1 - a));
    }
  }
}

/** A horizontal pill (a circle when w === h) with its top-left corner at (x, y). */
function pill(x: number, y: number, w: number, h: number): Shape {
  const r = h / 2;
  const cy = y + r;
  const left = x + r;
  const right = x + w - r;
  return (px, py) => {
    const cx = Math.min(Math.max(px, left), right);
    return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
  };
}

/** Extra stroke width in cells, right and down: makes the 1-cell font bold enough. */
const BOLD = 0.5;

/** Text size in glyph cells, bold included. */
function textCells(label: string): { w: number; h: number } {
  return { w: label.length * GLYPH_W + (label.length - 1) * GLYPH_GAP + BOLD, h: GLYPH_H + BOLD };
}

/** Ink test for `label` drawn with cell size `cell` from (x, y). */
function text(label: string, x: number, y: number, cell: number): Shape {
  const ink = (col: number, row: number): boolean => {
    if (row < 0 || row >= GLYPH_H || col < 0) return false;
    const glyph = GLYPHS[label[Math.floor(col / (GLYPH_W + GLYPH_GAP))] ?? ''];
    const gx = col % (GLYPH_W + GLYPH_GAP);
    return glyph !== undefined && gx < GLYPH_W && glyph[row]![gx] === '#';
  };
  return (px, py) => {
    const cx = (px - x) / cell;
    const cy = (py - y) / cell;
    const c0 = Math.floor(cx);
    const c1 = Math.floor(cx - BOLD);
    const r0 = Math.floor(cy);
    const r1 = Math.floor(cy - BOLD);
    return ink(c0, r0) || ink(c1, r0) || ink(c0, r1) || ink(c1, r1);
  };
}

/**
 * Returns a copy of the square `size`×`size` bitmap with the badge drawn in the top-right
 * corner: a red dot for '' (the flag state), or a red pill with white `label` text
 * ('1'…'9', '9+'). Characters without a glyph are skipped.
 */
export function drawBadge(bitmap: Uint8Array, size: number, label: string): Uint8Array {
  if (bitmap.length !== size * size * 4) {
    throw new Error(`bitmap is ${bitmap.length} bytes, expected ${size * size * 4}`);
  }
  const px = Uint8Array.from(bitmap);
  const chars = [...label].filter((c) => GLYPHS[c] !== undefined).join('');

  if (chars === '') {
    const d = size * 0.42;
    fill(px, size, { x0: size - d, y0: 0, x1: size, y1: d }, RED, pill(size - d, 0, d, d));
    return px;
  }

  const h = size * 0.62;
  // Glyphs take ~62% of the pill height; wide labels shrink to fit the icon width.
  const cells = textCells(chars);
  const cell = Math.min((h * 0.62) / cells.h, (size - h * 0.4) / cells.w);
  const textW = cells.w * cell;
  const textH = cells.h * cell;
  const w = Math.min(size, Math.max(h, textW + h * 0.4));
  const x = size - w;
  fill(px, size, { x0: x, y0: 0, x1: size, y1: h }, RED, pill(x, 0, w, h));
  const tx = x + (w - textW) / 2;
  const ty = (h - textH) / 2;
  fill(
    px,
    size,
    { x0: tx, y0: ty, x1: tx + textW, y1: ty + textH },
    WHITE,
    text(chars, tx, ty, cell),
  );
  return px;
}
