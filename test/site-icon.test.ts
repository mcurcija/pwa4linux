import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bestSize,
  checkIconPng,
  isStale,
  manifestUrlFrom,
  parseSiteIconMeta,
  SITE_ICON_MAX_AGE_MS,
  MAX_ICON_BYTES,
  parseManifestIcons,
  pickIcons,
  type ManifestIcon,
} from '../src/site-icon';
import { hostMatches } from '../src/policy/url';

const base = 'https://app.example.com/web/manifest.json';
const parse = (icons: unknown): ManifestIcon[] =>
  parseManifestIcons(JSON.stringify({ icons }), base);

function png(width: number, height = width, length = 33): Buffer {
  const b = Buffer.alloc(length);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

describe('parseManifestIcons', () => {
  it('resolves src against the manifest URL', () => {
    expect(parse([{ src: 'icons/a.png', sizes: '48x48', type: 'image/png' }])).toEqual([
      { url: 'https://app.example.com/web/icons/a.png', size: 48, purpose: 'any' },
    ]);
    expect(parse([{ src: '/a.png', sizes: '48x48' }])[0]?.url).toBe(
      'https://app.example.com/a.png',
    );
  });

  it('splits sizes and purposes into one entry each', () => {
    const icons = parse([{ src: 'a.png', sizes: '16x16 32X32', purpose: 'any maskable' }]);
    expect(icons.map((i) => `${i.purpose}:${i.size}`)).toEqual([
      'any:16',
      'any:32',
      'maskable:16',
      'maskable:32',
    ]);
  });

  it.each([
    ['non-square size', { src: 'a.png', sizes: '48x32' }],
    ['size "any"', { src: 'a.png', sizes: 'any' }],
    ['no sizes', { src: 'a.png' }],
    ['SVG type', { src: 'a.svg', sizes: '48x48', type: 'image/svg+xml' }],
    ['.ico claiming image/png', { src: 'a.ico', sizes: '256x256', type: 'image/png' }],
    ['no type, no .png', { src: 'a', sizes: '48x48' }],
    ['http:', { src: 'http://app.example.com/a.png', sizes: '48x48' }],
    ['data: URL', { src: 'data:image/png;base64,AAAA', sizes: '48x48', type: 'image/png' }],
    ['credentials', { src: 'https://u:p@cdn.example.com/a.png', sizes: '48x48' }],
    ['monochrome only', { src: 'a.png', sizes: '48x48', purpose: 'monochrome' }],
    ['non-string src', { src: 42, sizes: '48x48' }],
    ['empty src', { src: '', sizes: '48x48' }],
  ])('skips an entry with %s', (_, entry) => {
    expect(parse([entry])).toEqual([]);
  });

  it.each(['', 'not json', 'null', '[]', '{"icons":{}}', '{"icons":[null,1,"x"]}'])(
    'returns nothing for %j',
    (text) => {
      expect(parseManifestIcons(text, base)).toEqual([]);
    },
  );

  it('keeps PNGs on other hosts (icons usually come from a CDN)', () => {
    expect(parse([{ src: 'https://cdn.example.net/a.png', sizes: '48x48' }])).toHaveLength(1);
  });
});

describe('pickIcons', () => {
  it('maps hicolor sizes to URLs, ignoring other sizes', () => {
    const plan = pickIcons(
      parse([
        { src: 'a48.png', sizes: '48x48' },
        { src: 'a150.png', sizes: '150x150' },
        { src: 'a16.png', sizes: '16x16' },
      ]),
    );
    expect([...plan.keys()]).toEqual([16, 48]);
    expect(plan.get(48)).toEqual(['https://app.example.com/web/a48.png']);
  });

  it('uses only "any" icons when there are some', () => {
    const plan = pickIcons(
      parse([
        { src: 'm.png', sizes: '256x256 512x512', purpose: 'maskable' },
        { src: 'a.png', sizes: '256x256' },
      ]),
    );
    expect([...plan.entries()]).toEqual([[256, ['https://app.example.com/web/a.png']]]);
  });

  it('falls back to maskable icons when there is no "any" icon', () => {
    const plan = pickIcons(parse([{ src: 'm.png', sizes: '192x192', purpose: 'maskable' }]));
    expect([...plan.keys()]).toEqual([192]);
  });

  it('keeps every candidate for a size, in manifest order, without duplicates', () => {
    const plan = pickIcons(
      parse([
        { src: 'b.png', sizes: '64x64' },
        { src: 'c.png', sizes: '64x64', purpose: 'any maskable' },
        { src: 'b.png', sizes: '64x64' },
      ]),
    );
    expect(plan.get(64)).toEqual([
      'https://app.example.com/web/b.png',
      'https://app.example.com/web/c.png',
    ]);
  });
});

describe('Teams manifest (fixture, fetched 2026-12-05)', () => {
  const fixture = readFileSync(path.join(__dirname, 'fixtures', 'teams-manifest.json'), 'utf8');
  const plan = pickIcons(
    parseManifestIcons(fixture, 'https://teams.cloud.microsoft/manifest.json'),
  );

  it('installs the "any" PNGs at every hicolor size the manifest has', () => {
    expect([...plan.keys()]).toEqual([16, 32, 48, 64, 128, 192, 256, 512]);
    for (const urls of plan.values()) {
      expect(urls).toHaveLength(1);
      expect(urls[0]).toMatch(/\/windows\/teams-icon-pwa-v2025-\d+\.png$/);
    }
  });

  it('skips the .ico that claims to be a 256 px PNG', () => {
    expect(plan.get(256)?.some((u) => u.endsWith('.ico'))).toBe(false);
  });
});

describe('checkIconPng', () => {
  it('accepts a square PNG of the expected size', () => {
    expect(checkIconPng(png(48), 48)).toBeUndefined();
  });

  it('rejects the wrong size, non-square and non-PNG data', () => {
    expect(checkIconPng(png(64), 48)).toBe('64x64 instead of 48x48');
    expect(checkIconPng(png(48, 32), 48)).toBe('not a square PNG');
    expect(checkIconPng(Buffer.from('<svg/>'), 48)).toBe('not a square PNG');
  });

  it('rejects files over the size limit', () => {
    expect(checkIconPng(png(48, 48, MAX_ICON_BYTES + 1), 48)).toMatch(/^larger than/);
  });
});

describe('site icon meta', () => {
  it('parses what writeSiteIcons stores and rejects anything else', () => {
    expect(parseSiteIconMeta({ manifestUrl: 'https://a/m.json', fetchedAt: 5 })).toEqual({
      manifestUrl: 'https://a/m.json',
      fetchedAt: 5,
    });
    expect(parseSiteIconMeta({ manifestUrl: 'x', fetchedAt: '5' })).toBeUndefined();
    expect(parseSiteIconMeta({ manifestUrl: 'x', fetchedAt: Infinity })).toBeUndefined();
    expect(parseSiteIconMeta(null)).toBeUndefined();
  });

  it('is stale when missing, a week old, or from the future', () => {
    const now = 1_000_000_000_000;
    const at = (fetchedAt: number) => ({ manifestUrl: 'https://a/m.json', fetchedAt });
    expect(isStale(undefined, now)).toBe(true);
    expect(isStale(at(now - 1000), now)).toBe(false);
    expect(isStale(at(now - SITE_ICON_MAX_AGE_MS), now)).toBe(true);
    expect(isStale(at(now + 60_000), now)).toBe(true);
  });
});

describe('manifestUrlFrom', () => {
  const domains = ['teams.cloud.microsoft', 'teams.microsoft.com'];
  const from = (href: unknown) => manifestUrlFrom(href, domains, hostMatches);

  it("accepts https manifests on the app's own hosts", () => {
    expect(from('https://teams.cloud.microsoft/manifest.json')).toBe(
      'https://teams.cloud.microsoft/manifest.json',
    );
    expect(from('https://x.teams.microsoft.com/m.json')).toBe(
      'https://x.teams.microsoft.com/m.json',
    );
  });

  it.each([
    null,
    42,
    'manifest.json',
    'http://teams.cloud.microsoft/manifest.json',
    'https://evil.example/manifest.json',
    'https://login.microsoftonline.com/manifest.json',
    'https://u:p@teams.cloud.microsoft/manifest.json',
    'file:///etc/passwd',
    `https://teams.cloud.microsoft/${'a'.repeat(3000)}`,
  ])('refuses %j', (href) => {
    expect(from(href)).toBeUndefined();
  });
});

describe('bestSize', () => {
  it('takes 256 px or the next larger size, else the largest', () => {
    expect(bestSize([16, 256, 512])).toBe(256);
    expect(bestSize([16, 192, 512])).toBe(512);
    expect(bestSize([16, 48])).toBe(48);
    expect(bestSize([])).toBeUndefined();
  });
});
