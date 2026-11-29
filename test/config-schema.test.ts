import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Session } from 'electron';
import { describe, expect, it } from 'vitest';
import { appConfigSchema, PERMISSIONS, renderJsonSchema } from '../src/config/schema';

type ElectronPermission = Parameters<
  NonNullable<Parameters<Session['setPermissionRequestHandler']>[0]>
>[1];

// Compile-time check: every permission a config may name is one Electron knows.
const permissions: readonly ElectronPermission[] = PERMISSIONS;

describe('config schema', () => {
  it('only lists Electron permission names', () => {
    expect(permissions).not.toContain('unknown');
  });

  it('apps/schema.json is up to date (run `npm run schema`)', () => {
    const file = path.resolve(__dirname, '..', 'apps', 'schema.json');
    expect(readFileSync(file, 'utf8')).toBe(renderJsonSchema());
  });
});

describe('protocols', () => {
  const base = { id: 'x', name: 'X', startUrl: 'https://x.example/' };
  const parse = (protocols: unknown) => appConfigSchema.safeParse({ ...base, protocols });

  it('accepts a template and defaults open to main', () => {
    const result = parse([{ scheme: 'MSTeams', template: 'https://x.example{path}' }]);
    expect(result.success && result.data.protocols).toEqual([
      { scheme: 'msteams', template: 'https://x.example{path}', open: 'main' },
    ]);
  });

  it.each(['https', 'http', 'file', 'javascript'])('rejects the reserved scheme %s', (scheme) => {
    expect(parse([{ scheme, template: 'https://x.example{path}' }]).success).toBe(false);
  });

  it('rejects bad templates and duplicate schemes', () => {
    expect(parse([{ scheme: 'a', template: 'https://x.example/{oops}' }]).success).toBe(false);
    expect(
      parse([
        { scheme: 'a', template: 'https://x.example{path}' },
        { scheme: 'A', template: 'https://x.example{path}' },
      ]).success,
    ).toBe(false);
  });
});
