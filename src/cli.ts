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
