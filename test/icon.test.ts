import { describe, expect, it } from 'vitest';
import { rasterIcon } from '../src/icon';

const files = new Set(['/a/teams.png', '/a/logo.jpg']);
const exists = (f: string): boolean => files.has(f);

describe('rasterIcon', () => {
  it('swaps an SVG for the PNG next to it', () => {
    expect(rasterIcon('/a/teams.svg', '/d.png', exists)).toBe('/a/teams.png');
  });

  it('keeps existing raster files', () => {
    expect(rasterIcon('/a/logo.jpg', '/d.png', exists)).toBe('/a/logo.jpg');
  });

  it.each([undefined, '/a/outlook.svg', '/a/missing.png', '/a/icon.ico'])(
    'falls back for %j',
    (icon) => {
      expect(rasterIcon(icon, '/d.png', exists)).toBe('/d.png');
    },
  );
});
