// Config loading (§5.3): no electron imports, so it can be unit-tested against temp dirs.
//
// Layers, lowest precedence first:
//   1. <appsDir>/<id>.json          bundled app config
//   2. <userDir>/defaults.json      user settings shared by all apps, e.g. the organisation IdP
//   3. <userDir>/<id>.json          user settings for one app
// Objects are merged key by key. Arrays replace, except the domain lists (ADDITIVE_KEYS),
// which are appended so a user can add an IdP without copying the bundled domains.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { core } from 'zod';
import {
  ADDITIVE_KEYS,
  APP_ID,
  APP_SPECIFIC_KEYS,
  appConfigSchema,
  type AppConfig,
} from './schema';

export const DEFAULTS_FILE = 'defaults.json';

/** apps/schema.json is the generated JSON Schema, not an app. */
const SCHEMA_NAME = 'schema';

export class ConfigError extends Error {}

export interface LoadOptions {
  /** Directory with the bundled configs (`apps/` in the repo). */
  appsDir: string;
  /**
   * User config directory, normally ~/.config/pwa4linux. Undefined loads only the bundled
   * config, as packaging does: the builder's own overrides must not end up in a package.
   */
  userDir: string | undefined;
  /** Used to shorten user paths to `~/…` in messages. Defaults to os.homedir(). */
  homeDir?: string;
}

export interface LoadedConfig {
  config: AppConfig;
  /** Display names of the files that were merged, lowest precedence first. */
  sources: string[];
}

interface Layer {
  /** File name as shown in error messages. */
  label: string;
  dir: string;
  data: Record<string, unknown>;
}

type Path = readonly PropertyKey[];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function displayPath(file: string, homeDir: string): string {
  const rel = path.relative(homeDir, file);
  return rel.startsWith('..') || path.isAbsolute(rel) ? file : path.join('~', rel);
}

function readLayer(file: string, label: string): Layer {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new ConfigError(`${label}: ${(err as Error).message}`);
  }
  if (!isPlainObject(data)) throw new ConfigError(`${label}: expected a JSON object`);
  return { label, dir: path.dirname(file), data };
}

/** Bundled app ids, for the "unknown app" message. */
export function listBundledApps(appsDir: string): string[] {
  if (!existsSync(appsDir)) return [];
  return readdirSync(appsDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -'.json'.length))
    .filter((id) => APP_ID.test(id) && id !== SCHEMA_NAME)
    .sort();
}

function mergeInto(base: unknown, override: unknown, topLevel: boolean): unknown {
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return override === undefined ? base : override;
  }
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const current = base[key];
    const merged =
      topLevel && ADDITIVE_KEYS.has(key) && Array.isArray(current) && Array.isArray(value)
        ? [...(current as unknown[]), ...(value as unknown[])]
        : mergeInto(current, value, false);
    // defineProperty: a "__proto__" key from JSON must stay a plain (and rejected) key.
    Object.defineProperty(out, key, {
      value: merged,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

function hasPath(data: unknown, keys: Path): boolean {
  let node = data;
  for (const key of keys) {
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, key)) return false;
    node = (node as Record<PropertyKey, unknown>)[key];
  }
  return true;
}

/** The layer that supplied the value at `keys` in the merged config. */
function originOf(keys: Path, layers: readonly Layer[]): Layer {
  const [head, index] = keys;
  if (typeof head === 'string' && ADDITIVE_KEYS.has(head) && typeof index === 'number') {
    let offset = 0;
    for (const layer of layers) {
      const list = layer.data[head];
      if (!Array.isArray(list)) continue;
      if (index < offset + list.length) return layer;
      offset += list.length;
    }
  }
  // Longest prefix first; for each prefix, the highest-precedence layer that sets it.
  for (let depth = keys.length; depth > 0; depth--) {
    const prefix = keys.slice(0, depth);
    const layer = layers.findLast((l) => hasPath(l.data, prefix));
    if (layer) return layer;
  }
  return layers[0]!;
}

function formatPath(keys: Path): string {
  return keys
    .map((k, i) => (typeof k === 'number' ? `[${k}]` : i === 0 ? String(k) : `.${String(k)}`))
    .join('');
}

function formatIssues(issues: readonly core.$ZodIssue[], layers: readonly Layer[]): string {
  const lines = issues.flatMap((issue) => {
    // Report each unknown key on its own line, attributed to the file that contains it.
    const entries: [Path, string][] =
      issue.code === 'unrecognized_keys'
        ? issue.keys.map((k) => [[...issue.path, k], 'unknown key'])
        : [[issue.path, issue.message]];
    return entries.map(([keys, message]) => {
      const where = keys.length > 0 ? `${formatPath(keys)}: ` : '';
      return `${originOf(keys, layers).label}: ${where}${message}`;
    });
  });
  return [...new Set(lines)].join('\n');
}

/**
 * Loads, merges and validates the config for one app.
 * Throws ConfigError with one readable line per problem, e.g.
 * `apps/teams.json: badge.pattern: invalid regex: …`.
 */
export function loadAppConfig(appId: string, options: LoadOptions): LoadedConfig {
  if (!APP_ID.test(appId)) throw new ConfigError(`Invalid app id "${appId}"`);
  const homeDir = options.homeDir ?? os.homedir();

  const bundledFile = path.join(options.appsDir, `${appId}.json`);
  if (!existsSync(bundledFile)) {
    const known = listBundledApps(options.appsDir);
    throw new ConfigError(
      `Unknown app "${appId}": there is no apps/${appId}.json.` +
        (known.length > 0 ? ` Known apps: ${known.join(', ')}` : ''),
    );
  }
  const layers: Layer[] = [readLayer(bundledFile, `apps/${appId}.json`)];

  const { userDir } = options;
  const defaultsFile = userDir === undefined ? undefined : path.join(userDir, DEFAULTS_FILE);
  if (defaultsFile !== undefined && existsSync(defaultsFile)) {
    const layer = readLayer(defaultsFile, displayPath(defaultsFile, homeDir));
    const misplaced = Object.keys(layer.data).filter((k) => APP_SPECIFIC_KEYS.has(k));
    if (misplaced.length > 0) {
      throw new ConfigError(
        misplaced.map((k) => `${layer.label}: ${k}: app-specific, set it in <id>.json`).join('\n'),
      );
    }
    layers.push(layer);
  }

  const userFile = userDir === undefined ? undefined : path.join(userDir, `${appId}.json`);
  if (userFile !== undefined && existsSync(userFile))
    layers.push(readLayer(userFile, displayPath(userFile, homeDir)));

  const merged = layers.reduce<unknown>((acc, l) => mergeInto(acc, l.data, true), {});
  const result = appConfigSchema.safeParse(merged);
  if (!result.success) throw new ConfigError(formatIssues(result.error.issues, layers));

  const config = result.data;
  if (config.id !== appId) {
    throw new ConfigError(
      `${originOf(['id'], layers).label}: id: must be "${appId}" (the file name)`,
    );
  }
  if (config.icon !== undefined && !path.isAbsolute(config.icon)) {
    config.icon = path.resolve(originOf(['icon'], layers).dir, config.icon);
  }
  return { config, sources: layers.map((l) => l.label) };
}
