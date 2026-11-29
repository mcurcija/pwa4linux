import { describe, expect, it } from 'vitest';
import { drawBadge } from '../src/badge/overlay';

const SIZE = 64;

/** Opaque blue (B G R A) everywhere. */
function blue(): Uint8Array {
  const px = new Uint8Array(SIZE * SIZE * 4);
  for (let i = 0; i < px.length; i += 4) px.set([0xff, 0, 0, 0xff], i);
  return px;
}

function pixel(px: Uint8Array, x: number, y: number): number[] {
  const i = (y * SIZE + x) * 4;
  return [...px.subarray(i, i + 4)];
}

const RED = [0x25, 0x30, 0xd9, 0xff];
const WHITE = [0xff, 0xff, 0xff, 0xff];
const BLUE = [0xff, 0, 0, 0xff];

describe('drawBadge', () => {
  it('does not modify its input', () => {
    const input = blue();
    drawBadge(input, SIZE, '3');
    expect(input).toEqual(blue());
  });

  it('draws a dot for the flag, top right, and leaves the rest alone', () => {
    const out = drawBadge(blue(), SIZE, '');
    const r = SIZE * 0.21;
    expect(pixel(out, Math.round(SIZE - r), Math.round(r))).toEqual(RED);
    expect(pixel(out, 2, SIZE - 2)).toEqual(BLUE);
    expect(pixel(out, SIZE - 2, SIZE - 2)).toEqual(BLUE);
    expect(pixel(out, 10, 2)).toEqual(BLUE);
  });

  it('draws white text on a red pill', () => {
    const out = drawBadge(blue(), SIZE, '8');
    const cy = Math.round(SIZE * 0.31);
    const cx = Math.round(SIZE - SIZE * 0.31);
    // The middle bar of the 8 is ink; just left of the glyph is the pill.
    const row = Array.from({ length: SIZE }, (_, x) => pixel(out, x, cy));
    expect(row).toContainEqual(WHITE);
    expect(row).toContainEqual(RED);
    expect(pixel(out, cx, SIZE - 2)).toEqual(BLUE);
  });

  it('makes the pill wider for two characters', () => {
    const redWidth = (out: Uint8Array): number => {
      const y = 3;
      return Array.from({ length: SIZE }, (_, x) => pixel(out, x, y)).filter(
        (p) => p[2]! > 0xc0 && p[0]! < 0x80,
      ).length;
    };
    expect(redWidth(drawBadge(blue(), SIZE, '9+'))).toBeGreaterThan(
      redWidth(drawBadge(blue(), SIZE, '9')),
    );
  });

  it('blends edges (anti-aliasing) and composites onto transparency', () => {
    const out = drawBadge(new Uint8Array(SIZE * SIZE * 4), SIZE, '');
    const alphas = new Set<number>();
    for (let i = 3; i < out.length; i += 4) alphas.add(out[i]!);
    expect([...alphas].some((a) => a > 0 && a < 255)).toBe(true);
    // Premultiplied: no channel exceeds alpha.
    for (let i = 0; i < out.length; i += 4) {
      expect(Math.max(out[i]!, out[i + 1]!, out[i + 2]!)).toBeLessThanOrEqual(out[i + 3]!);
    }
  });

  it('rejects a bitmap of the wrong size', () => {
    expect(() => drawBadge(new Uint8Array(10), SIZE, '1')).toThrow(/expected 16384/);
  });
});
