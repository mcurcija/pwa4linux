// Pure: minimal user override for the Phase 1 spike. Phase 2 replaces this with
// config/schema.ts + config/load.ts (zod, deep merge, readable errors).

export interface DomainLists {
  internalDomains?: string[];
  authDomains?: string[];
}

const DOMAIN_KEYS = ['internalDomains', 'authDomains'] as const;

function stringArray(value: unknown, where: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string' && v !== '')) {
    throw new Error(`${where}: expected an array of domain names`);
  }
  return value;
}

/**
 * Appends the override's domain lists to the bundled ones (deduplicated), so users can
 * add their organisation's IdP (e.g. `oidc.silverfort.com`) without copying the defaults.
 * Other keys in the override are ignored for now.
 */
export function applyDomainOverride<T extends DomainLists>(
  base: T,
  override: unknown,
  source: string,
): T {
  if (typeof override !== 'object' || override === null || Array.isArray(override)) {
    throw new Error(`${source}: expected a JSON object`);
  }
  const result = { ...base };
  for (const key of DOMAIN_KEYS) {
    const extra = stringArray((override as Record<string, unknown>)[key], `${source}: ${key}`);
    if (extra.length === 0) continue;
    const current = stringArray(base[key], key);
    result[key] = [...new Set([...current, ...extra.map((d) => d.toLowerCase())])];
  }
  return result;
}
