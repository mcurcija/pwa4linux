// Pure CLI parsing: no electron imports, so it can be unit-tested.

export interface CliOptions {
  appId: string;
  /** `--hidden`: start in the tray, as autostart entries do. */
  hidden: boolean;
}

const APP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export class CliError extends Error {}

/**
 * Parses `--app=<id>` or `--app <id>` from argv.
 * Unknown arguments are ignored: Chromium and the desktop launcher (%u) add their own.
 */
export function parseCli(argv: readonly string[]): CliOptions {
  let appId: string | undefined;
  let hidden = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith('--app=')) {
      appId = arg.slice('--app='.length);
    } else if (arg === '--app') {
      appId = argv[i + 1];
      i++;
    } else if (arg === '--hidden') {
      hidden = true;
    }
  }
  if (appId === undefined) {
    throw new CliError('Missing required option --app=<id> (e.g. --app=teams)');
  }
  if (!APP_ID.test(appId)) {
    throw new CliError(`Invalid app id "${appId}": use lowercase letters, digits and dashes`);
  }
  return { appId, hidden };
}

/** `pwa4linux <command> …`: launcher management instead of running an app (§3.9). */
export type Command =
  | { kind: 'install'; apps: string[] | 'all' }
  | { kind: 'uninstall'; apps: string[] | 'all' }
  | { kind: 'list' }
  | { kind: 'set-default'; appId: string; scheme: string }
  | { kind: 'help' };

export const USAGE = `Usage:
  pwa4linux --app=<id> [--hidden] [<link>]   run an app (a link such as msteams:… or mailto:…)
  pwa4linux install <id>… | --all            add app launchers and icons (--all skips demo apps)
  pwa4linux uninstall <id>… | --all          remove them
  pwa4linux list                             show apps, launchers and default handlers
  pwa4linux set-default <id> <scheme>        make the app the default for scheme: links
  pwa4linux set-default-mailto <id>          same as set-default <id> mailto`;

const COMMANDS = new Set(['install', 'uninstall', 'list', 'set-default', 'set-default-mailto']);

/** Switches Chromium or a launcher may add; they are not ours to reject. */
const FOREIGN_SWITCH = /^--(no-sandbox|ozone-platform(=.*)?|enable-features=.*|disable-gpu)$/;

/** The arguments after the binary (packaged) or after `electron <appPath>` (dev). */
export function userArgs(argv: readonly string[], defaultApp: boolean): string[] {
  return argv.slice(defaultApp ? 2 : 1);
}

function appIds(args: readonly string[], command: string): string[] | 'all' {
  const all = args.includes('--all');
  const ids = args.filter((a) => a !== '--all');
  if (all && ids.length > 0) throw new CliError(`${command}: use either --all or app ids`);
  if (all) return 'all';
  if (ids.length === 0) throw new CliError(`${command}: name at least one app id, or --all`);
  return ids.map(checkId);
}

function checkId(id: string): string {
  if (!APP_ID.test(id)) {
    throw new CliError(`Invalid app id "${id}": use lowercase letters, digits and dashes`);
  }
  return id;
}

/**
 * The subcommand in `args` (see `userArgs`), or undefined when the process should run an
 * app: the first argument is then an option such as --app or a link, never a command name.
 */
export function parseCommand(args: readonly string[]): Command | undefined {
  const [first, ...rest] = args;
  if (first === '--help' || first === '-h' || first === 'help') return { kind: 'help' };
  if (first === undefined || !COMMANDS.has(first)) return undefined;
  const own = rest.filter((a) => !FOREIGN_SWITCH.test(a));
  const unknown = own.find((a) => a.startsWith('-') && a !== '--all');
  if (unknown !== undefined) throw new CliError(`${first}: unknown option ${unknown}`);

  switch (first) {
    case 'install':
    case 'uninstall':
      return { kind: first, apps: appIds(own, first) };
    case 'list':
      if (own.length > 0) throw new CliError('list takes no arguments');
      return { kind: 'list' };
    case 'set-default-mailto':
      if (own.length !== 1) throw new CliError('Usage: pwa4linux set-default-mailto <id>');
      return { kind: 'set-default', appId: checkId(own[0]!), scheme: 'mailto' };
    default: {
      const [id, scheme, ...extra] = own;
      if (id === undefined || scheme === undefined || extra.length > 0 || id === '--all') {
        throw new CliError('Usage: pwa4linux set-default <id> <scheme>');
      }
      return { kind: 'set-default', appId: checkId(id), scheme: scheme.toLowerCase() };
    }
  }
}
