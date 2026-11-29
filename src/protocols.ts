// Pure protocol handling (§3.9): no electron imports.
//
// A protocol link such as `msteams:/l/meetup-join/…` or `mailto:a@b.c?subject=Hi` reaches
// the app as a command-line argument (first launch) or through `second-instance`. The
// app config maps each scheme to an http(s) URL with a template:
//
//   { "scheme": "msteams", "template": "https://teams.microsoft.com{path}" }
//   { "scheme": "mailto",  "template": "https://outlook.office.com/mail/deeplink/compose?to={to}&subject={subject}" }

import { hostMatches } from './policy/url';

/** One configured protocol, as in the app config. */
export interface Protocol {
  scheme: string;
  template: string;
  /** Where the resolved URL opens: in the main window or in a new window. */
  open?: 'main' | 'window';
}

/**
 * Template placeholders:
 * - `{path}`: what follows `scheme:`, as a path starting with `/`. For `scheme://host/p?q`
 *   the authority is dropped (`/p?q`). Inserted as given (already URL syntax).
 * - `{url}`: the whole protocol link, percent-encoded for use as a query value.
 * - `{to}`, `{cc}`, `{bcc}`, `{subject}`, `{body}`: `mailto:` fields (RFC 6068), decoded
 *   and then percent-encoded, empty when absent. Several addresses are joined with `,`.
 */
export const PLACEHOLDERS = ['path', 'url', 'to', 'cc', 'bcc', 'subject', 'body'] as const;
type Placeholder = (typeof PLACEHOLDERS)[number];

const PLACEHOLDER = /\{([a-z]+)\}/g;

/** Schemes that may never be configured: they belong to the browser or are dangerous. */
export const RESERVED_SCHEMES: ReadonlySet<string> = new Set([
  'about',
  'blob',
  'chrome',
  'data',
  'devtools',
  'file',
  'filesystem',
  'ftp',
  'http',
  'https',
  'javascript',
  'view-source',
  'ws',
  'wss',
]);

/** Why a template is unusable, or undefined if it is fine. Used by the config schema. */
export function templateProblem(template: string): string | undefined {
  const unknown = [...template.matchAll(PLACEHOLDER)]
    .map((m) => m[1]!)
    .filter((name) => !(PLACEHOLDERS as readonly string[]).includes(name));
  if (unknown.length > 0) {
    return `unknown placeholder {${unknown[0]}}; use ${PLACEHOLDERS.map((p) => `{${p}}`).join(', ')}`;
  }
  // {path} always starts with `/`, so `https://host{path}` is fine.
  const withPath = template.replaceAll('{path}', '/');
  // A non-empty host right after `//`: with `https://{path}` the link would pick the host.
  const authority = /^https?:\/\/([^/?#]+)/i.exec(withPath)?.[1];
  if (authority === undefined) return 'expected an http(s) URL with a host';
  // `https://{to}.example` would let the link choose the host.
  if (authority.includes('{')) return 'placeholders may not appear in the host';
  try {
    new URL(withPath.replace(PLACEHOLDER, ''));
  } catch {
    return 'expected an http(s) URL with placeholders';
  }
  return undefined;
}

/** The configured protocol whose scheme `arg` uses, compared case-insensitively. */
function protocolOf<P extends Protocol>(arg: string, protocols: readonly P[]): P | undefined {
  const colon = arg.indexOf(':');
  if (colon < 1) return undefined;
  const scheme = arg.slice(0, colon).toLowerCase();
  return protocols.find((p) => p.scheme === scheme);
}

/**
 * The first argument that is a link for one of `protocols`, e.g. from `%u` on the Exec
 * line. Options (`--…`) are skipped; so are paths, which never contain `scheme:` first.
 */
export function findProtocolArg<P extends Protocol>(
  argv: readonly string[],
  protocols: readonly P[],
): { protocol: P; link: string } | undefined {
  for (const arg of argv) {
    if (arg.startsWith('-')) continue;
    const protocol = protocolOf(arg, protocols);
    if (protocol) return { protocol, link: arg };
  }
  return undefined;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value; // a stray `%`: keep the text as it is
  }
}

/** RFC 6068: `mailto:to1,to2?cc=…&subject=…`. `+` is a literal plus, not a space. */
export function parseMailto(
  link: string,
): Record<'to' | 'cc' | 'bcc' | 'subject' | 'body', string> {
  const rest = link.slice(link.indexOf(':') + 1);
  const q = rest.indexOf('?');
  const fields = { to: [] as string[], cc: [] as string[], bcc: [] as string[] };
  const text = { subject: [] as string[], body: [] as string[] };
  const to = decode(q === -1 ? rest : rest.slice(0, q));
  if (to !== '') fields.to.push(to);
  if (q !== -1) {
    for (const pair of rest.slice(q + 1).split('&')) {
      const eq = pair.indexOf('=');
      const key = decode(eq === -1 ? pair : pair.slice(0, eq)).toLowerCase();
      const value = decode(eq === -1 ? '' : pair.slice(eq + 1));
      if (value === '') continue;
      if (key === 'to' || key === 'cc' || key === 'bcc') fields[key].push(value);
      else if (key === 'subject' || key === 'body') text[key].push(value);
    }
  }
  return {
    to: fields.to.join(','),
    cc: fields.cc.join(','),
    bcc: fields.bcc.join(','),
    subject: text.subject.join(' '),
    body: text.body.join('\n'),
  };
}

/** `{path}`: the part after `scheme:` as an absolute path, without any authority. */
function linkPath(link: string): string {
  let rest = link.slice(link.indexOf(':') + 1);
  if (rest.startsWith('//')) {
    const end = rest.slice(2).search(/[/?#]/);
    rest = end === -1 ? '' : rest.slice(2 + end);
  }
  return rest.startsWith('/') ? rest : '/' + rest;
}

/**
 * The http(s) URL for a protocol link, or undefined if the link is malformed or the result
 * would leave the app's domains (`domains`, see `allowedDomains`). The domain check is what
 * keeps a crafted link from opening a foreign page inside the app.
 */
export function resolveProtocolUrl(
  link: string,
  protocol: Protocol,
  domains: readonly string[],
): string | undefined {
  // Links come from other programs: no whitespace or control characters, bounded length.
  // eslint-disable-next-line no-control-regex
  if (link.length > 8192 || /[\s\u0000-\u001f\u007f]/.test(link)) return undefined;
  const mail = protocol.scheme === 'mailto' ? parseMailto(link) : undefined;
  const values: Record<Placeholder, string> = {
    path: linkPath(link),
    url: encodeURIComponent(link),
    to: encodeURIComponent(mail?.to ?? ''),
    cc: encodeURIComponent(mail?.cc ?? ''),
    bcc: encodeURIComponent(mail?.bcc ?? ''),
    subject: encodeURIComponent(mail?.subject ?? ''),
    body: encodeURIComponent(mail?.body ?? ''),
  };
  const raw = protocol.template.replace(PLACEHOLDER, (m, name: string) =>
    Object.hasOwn(values, name) ? values[name as Placeholder] : m,
  );
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  return hostMatches(url.href, domains) ? url.href : undefined;
}
