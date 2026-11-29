// Pure permission policy (§3.7): no electron imports.

import { hostMatches } from './url';

export interface PermissionRules {
  /** Permissions from the config (`permissions`). */
  granted: ReadonlySet<string>;
  /** The URL policy's allow-list: see `allowedDomains`. */
  domains: readonly string[];
}

/** `decidePermission` with the rules bound, as used by the screen-share handler. */
export type PermissionGate = (
  permission: string,
  requesting: string | undefined,
  context: readonly (string | undefined)[],
) => boolean;

/**
 * Grants a permission only if the config lists it and every page involved is internal:
 * the frame that asks (`requesting`, a URL or an origin) and, when known, the pages around
 * it (`context`: the top-level page, the embedding frame). An undefined context entry is
 * unknown and skipped, but an unknown requester is denied. So a third-party iframe inside
 * Teams gets nothing, and neither does a Teams iframe inside a foreign page.
 */
export function decidePermission(
  permission: string,
  requesting: string | undefined,
  context: readonly (string | undefined)[],
  rules: PermissionRules,
): boolean {
  if (!rules.granted.has(permission)) return false;
  if (requesting === undefined || !hostMatches(requesting, rules.domains)) return false;
  return context.every((url) => url === undefined || hostMatches(url, rules.domains));
}

/** Log line text for a decision, with the origin only (URLs may carry tokens). */
export function describePermission(
  kind: 'request' | 'check' | 'display-media',
  permission: string,
  requesting: string | undefined,
  granted: boolean,
): string {
  return `${granted ? 'granted' : 'denied'} ${kind} ${permission} for ${originOf(requesting)}`;
}

function originOf(raw: string | undefined): string {
  if (raw === undefined || raw === '') return '(unknown origin)';
  try {
    const origin = new URL(raw).origin;
    return origin === 'null' ? raw.slice(0, 40) : origin;
  } catch {
    return raw.slice(0, 40);
  }
}
