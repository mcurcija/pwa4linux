import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Session } from 'electron';
import { describe, expect, it } from 'vitest';
import { PERMISSIONS, renderJsonSchema } from '../src/config/schema';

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
