// Dev launcher for the Phase 1 identity spike. Runs under plain Node, not Electron:
//
//   node dist/dev-launcher.js install --app=<id> [--variant=a|b|c]
//   node dist/dev-launcher.js uninstall --app=<id>
//
// Writes ~/.local/share/applications/pwa4linux-<id>.desktop pointing at this checkout.
// Identity experiments (plan, Phase 1 step 3):
//   a) app.setDesktopName('pwa4linux-<id>.desktop') in bootstrap.ts (default)
//   b) --class=pwa4linux-<id> on the Exec line, setDesktopName skipped
//   c) CHROME_DESKTOP=pwa4linux-<id>.desktop in the environment, setDesktopName skipped
// Replaced by real install/uninstall subcommands in Phase 7.

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CliError, parseCli } from './cli';
import { loadAppConfig } from './config/load';
import { desktopId, renderDesktopEntry } from './desktop-entry';

type Variant = 'a' | 'b' | 'c';

const repo = path.resolve(__dirname, '..');

function applicationsDir(): string {
  const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(dataHome, 'applications');
}

function configDir(): string {
  const configHome = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(configHome, 'pwa4linux');
}

function findIcon(appId: string, configured: string | undefined): string {
  if (configured !== undefined) return configured;
  for (const ext of ['svg', 'png']) {
    const file = path.join(repo, 'apps', 'icons', `${appId}.${ext}`);
    if (existsSync(file)) return file;
  }
  return 'internet-web-browser';
}

function execLine(appId: string, variant: Variant): string[] {
  const id = desktopId(appId);
  const electron = [path.join(repo, 'node_modules', '.bin', 'electron'), repo, `--app=${appId}`];
  switch (variant) {
    case 'a':
      return electron;
    case 'b':
      return ['env', 'PWA4LINUX_SKIP_DESKTOP_NAME=1', ...electron, `--class=${id}`];
    case 'c':
      return ['env', 'PWA4LINUX_SKIP_DESKTOP_NAME=1', `CHROME_DESKTOP=${id}.desktop`, ...electron];
  }
}

function refreshDesktopDatabase(dir: string): void {
  // Best effort: KDE and GNOME also pick up changes without it.
  execFile('update-desktop-database', [dir], () => {});
}

function main(argv: readonly string[]): void {
  const [command] = argv;
  const { appId } = parseCli(argv);
  const variantArg = argv.find((a) => a.startsWith('--variant='))?.slice('--variant='.length);
  const variant = (variantArg ?? 'a') as Variant;
  if (!['a', 'b', 'c'].includes(variant)) throw new CliError(`Unknown --variant=${variantArg}`);

  const dir = applicationsDir();
  const file = path.join(dir, `${desktopId(appId)}.desktop`);

  if (command === 'uninstall') {
    rmSync(file, { force: true });
    refreshDesktopDatabase(dir);
    console.log(`Removed ${file}`);
    return;
  }
  if (command !== 'install') {
    throw new CliError('Usage: dev-launcher install|uninstall --app=<id> [--variant=a|b|c]');
  }

  const { config } = loadAppConfig(appId, {
    appsDir: path.join(repo, 'apps'),
    userDir: configDir(),
  });
  if (!existsSync(path.join(repo, 'dist', 'main.js'))) {
    console.warn('Warning: dist/main.js is missing, run `npm run build` before launching.');
  }

  const text = renderDesktopEntry({
    appId,
    name: config.name,
    comment: `${config.name} (pwa4linux dev, variant ${variant})`,
    exec: execLine(appId, variant),
    icon: findIcon(appId, config.icon),
  });
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, text);
  refreshDesktopDatabase(dir);
  console.log(`Wrote ${file} (variant ${variant})`);
}

try {
  main(process.argv.slice(2));
} catch (err) {
  console.error(`dev-launcher: ${(err as Error).message}`);
  process.exitCode = 2;
}
