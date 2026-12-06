// Pure .desktop file rendering: no electron imports.
// Spec: https://specifications.freedesktop.org/desktop-entry-spec/latest/

/** Desktop file id and window identity for an app, e.g. `pwa4linux-teams`. */
export function desktopId(appId: string): string {
  return `pwa4linux-${appId}`;
}

export interface DesktopEntry {
  appId: string;
  name: string;
  /** Command and arguments, unquoted. A `%u` field code is appended unless `urlArg` is false. */
  exec: readonly string[];
  urlArg?: boolean;
  icon: string;
  comment?: string;
  /** URL schemes to declare as `x-scheme-handler/<scheme>` (§3.9). Never set as default. */
  schemes?: readonly string[];
}

const SCHEME = /^[a-z][a-z0-9+.-]*$/;

// Characters that force an Exec argument to be quoted (spec: "Exec key").
const RESERVED = /[\s"'\\><~|&;$*?#()`]/;

/** Escapes a value of type string/localestring (spec: "Possible value types"). */
function escapeValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
    .replace(/\r/g, '\\r')
    .replace(/^ /, '\\s');
}

/**
 * Quotes one Exec argument. Inside double quotes, `"`, `` ` ``, `$` and `\` are
 * backslash-escaped. A literal `%` is written as `%%`. The result still goes through
 * escapeValue, because Exec is itself a string value.
 */
export function quoteExecArg(arg: string): string {
  if (arg === '' || /[\n\r]/.test(arg)) {
    throw new Error(`Exec argument must be non-empty and single-line: ${JSON.stringify(arg)}`);
  }
  const percent = arg.replace(/%/g, '%%');
  if (!RESERVED.test(percent)) return percent;
  return `"${percent.replace(/["`$\\]/g, '\\$&')}"`;
}

export function renderDesktopEntry(entry: DesktopEntry): string {
  const id = desktopId(entry.appId);
  const fieldCodes = entry.urlArg === false ? [] : ['%u'];
  const exec = [...entry.exec.map(quoteExecArg), ...fieldCodes].join(' ');
  const schemes = entry.schemes ?? [];
  for (const scheme of schemes) {
    if (!SCHEME.test(scheme)) throw new Error(`Invalid URL scheme: ${JSON.stringify(scheme)}`);
  }
  const lines = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${escapeValue(entry.name)}`,
    ...(entry.comment ? [`Comment=${escapeValue(entry.comment)}`] : []),
    `Exec=${escapeValue(exec)}`,
    `Icon=${escapeValue(entry.icon)}`,
    `StartupWMClass=${id}`,
    'StartupNotify=true',
    'Terminal=false',
    'Categories=Network;',
    ...(schemes.length > 0
      ? [`MimeType=${schemes.map((s) => `x-scheme-handler/${s};`).join('')}`]
      : []),
    `X-Pwa4linux-App=${entry.appId}`,
  ];
  return lines.join('\n') + '\n';
}

/**
 * Sets (or, with undefined, removes) keys in the `[Desktop Entry]` group of an existing
 * file, leaving every other line as it is. New keys go at the end of the group.
 */
export function patchDesktopEntry(
  text: string,
  changes: Readonly<Record<string, string | undefined>>,
): string {
  const lines = text.replace(/\n$/, '').split('\n');
  const start = lines.findIndex((l) => l.trim() === '[Desktop Entry]');
  if (start === -1) throw new Error('not a desktop entry: no [Desktop Entry] group');
  let end = lines.findIndex((l, i) => i > start && /^\s*\[/.test(l));
  if (end === -1) end = lines.length;
  const group = lines.slice(start + 1, end);
  const pending = new Map(Object.entries(changes));
  const patched = group.flatMap((line) => {
    const key = /^([A-Za-z0-9-]+)\s*=/.exec(line)?.[1];
    if (key === undefined || !pending.has(key)) return [line];
    const value = pending.get(key);
    pending.delete(key);
    return value === undefined ? [] : [`${key}=${escapeValue(value)}`];
  });
  // Keep a blank line that separates the group from the next one after the new keys.
  let tail = patched.length;
  while (tail > 0 && patched[tail - 1]!.trim() === '') tail--;
  const added = [...pending].flatMap(([k, v]) =>
    v === undefined ? [] : [`${k}=${escapeValue(v)}`],
  );
  patched.splice(tail, 0, ...added);
  return [...lines.slice(0, start + 1), ...patched, ...lines.slice(end)].join('\n') + '\n';
}

const ESCAPES: Readonly<Record<string, string>> = { s: ' ', n: '\n', t: '\t', r: '\r', '\\': '\\' };

function unescapeValue(value: string): string {
  return value.replace(/\\(.)/g, (seq, c: string) => ESCAPES[c] ?? seq);
}

/** Value of a key in the `[Desktop Entry]` group, unescaped; undefined if missing. */
export function desktopEntryValue(text: string, key: string): string | undefined {
  let inGroup = false;
  for (const line of text.split('\n')) {
    if (/^\s*\[/.test(line)) {
      if (inGroup) return undefined;
      inGroup = line.trim() === '[Desktop Entry]';
      continue;
    }
    if (!inGroup) continue;
    const m = /^([A-Za-z0-9-]+)\s*=\s?(.*)$/.exec(line);
    if (m?.[1] === key) return unescapeValue(m[2]!);
  }
  return undefined;
}

/** The program of an Exec value: its first argument, unquoted. */
export function execProgram(exec: string): string | undefined {
  const quoted = /^"((?:[^"\\]|\\.)*)"/.exec(exec);
  if (quoted) return quoted[1]!.replace(/\\(.)/g, '$1');
  const word = /^[^\s]+/.exec(exec)?.[0];
  return word?.replace(/%%/g, '%');
}
