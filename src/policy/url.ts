// Pure URL policy (§3.1): no electron imports.

const EXTERNAL_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:']);
const INTERNAL_SCHEMES = new Set(['http:', 'https:']);

export type NavigationKind = 'internal' | 'external' | 'blocked';

function parse(rawUrl: string): URL | undefined {
  try {
    return new URL(rawUrl);
  } catch {
    return undefined;
  }
}

/**
 * True if the URL's host equals one of the domains or is a subdomain of one.
 * Never uses includes/endsWith(domain): `evilmicrosoftonline.com` must not match
 * `microsoftonline.com`.
 */
export function hostMatches(rawUrl: string, domains: readonly string[]): boolean {
  const url = parse(rawUrl);
  if (!url || !INTERNAL_SCHEMES.has(url.protocol)) return false;
  const host = url.hostname.toLowerCase();
  if (host === '') return false;
  return domains.some((d) => {
    const domain = d.toLowerCase();
    return host === domain || host.endsWith('.' + domain);
  });
}

/** Only these schemes may be passed to shell.openExternal (Electron security checklist #15). */
export function isSafeExternal(rawUrl: string): boolean {
  const url = parse(rawUrl);
  return url !== undefined && EXTERNAL_SCHEMES.has(url.protocol);
}

/** Internal URLs stay in the app, external ones go to the default browser, the rest is dropped. */
export function classifyNavigation(rawUrl: string, domains: readonly string[]): NavigationKind {
  if (hostMatches(rawUrl, domains)) return 'internal';
  if (isSafeExternal(rawUrl)) return 'external';
  return 'blocked';
}
