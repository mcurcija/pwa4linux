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
