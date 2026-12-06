// `pwa4linux install/uninstall/list/set-default` (§3.9). No electron imports: main.ts
// passes the paths and the runtime in, and external tools run through `ctx.run`, so this
// is tested against temp dirs with a fake runner.

import { existsSync, readdirSync } from 'node:fs';
import { isAutostartEnabled, launchPathProblem, setAutostart, type Runtime } from './autostart';
import { USAGE, type Command } from './cli';
import { listBundledApps, loadAppConfig } from './config/load';
import { APP_ID, type AppConfig } from './config/schema';
import { desktopId } from './desktop-entry';
import {
  appIcon,
  applicationsDir,
  iconThemeDir,
  installLauncher,
  isLauncherInstalled,
  systemLauncher,
  uninstallLauncher,
} from './launchers';
import type { RunResult } from './run';

export type { RunResult } from './run';

export interface CommandContext {
  /** Bundled configs (`apps/`). */
  appsDir: string;
  /** ~/.config/pwa4linux */
  userDir: string;
  /** $XDG_CONFIG_HOME or ~/.config, for autostart entries. */
  configHome: string;
  /** $XDG_DATA_HOME or ~/.local/share */
  dataHome: string;
  /** $XDG_DATA_DIRS, where the deb/rpm launchers live (/usr/share/applications). */
  dataDirs: readonly string[];
  /** os.tmpdir() and the like: an AppImage there makes launchers that break later. */
  tmpDirs: readonly string[];
  runtime: Runtime;
  /** Runs an external tool; never throws, a missing tool is `ok: false`. */
  run: (command: string, args: string[]) => Promise<RunResult>;
  out: (line: string) => void;
  err: (line: string) => void;
}

function load(id: string, ctx: CommandContext): AppConfig {
  return loadAppConfig(id, { appsDir: ctx.appsDir, userDir: ctx.userDir }).config;
}

/** Launchers that point at a pwa4linux app, by the file name `pwa4linux-<id>.desktop`. */
function installedIds(dataHome: string): string[] {
  const dir = applicationsDir(dataHome);
  if (!existsSync(dir)) return [];
  const prefix = desktopId('');
  return readdirSync(dir)
    .filter((f) => f.startsWith(prefix) && f.endsWith('.desktop'))
    .map((f) => f.slice(prefix.length, -'.desktop'.length))
    .filter((id) => APP_ID.test(id))
    .sort();
}

/** Lets menus and the scheme handler lookup see the change. Best effort: both are optional. */
async function refreshCaches(ctx: CommandContext): Promise<void> {
  await ctx.run('update-desktop-database', [applicationsDir(ctx.dataHome)]);
  const theme = iconThemeDir(ctx.dataHome);
  if (existsSync(theme)) await ctx.run('gtk-update-icon-cache', ['-q', '-t', '-f', theme]);
}

async function install(apps: string[] | 'all', ctx: CommandContext): Promise<number> {
  let ids = apps === 'all' ? listBundledApps(ctx.appsDir) : apps;
  let failed = 0;
  const configs: AppConfig[] = [];
  for (const id of ids) {
    try {
      configs.push(load(id, ctx));
    } catch (err) {
      ctx.err(`${id}: ${(err as Error).message}`);
      failed++;
    }
  }
  const problem = launchPathProblem(ctx.runtime, ctx.tmpDirs);
  if (problem !== undefined) ctx.err(`warning: ${problem}`);
  if (apps === 'all') {
    const demos = configs.filter((c) => c.demo).map((c) => c.id);
    if (demos.length > 0) ctx.out(`Skipping demo apps: ${demos.join(', ')}`);
    ids = configs.filter((c) => !c.demo).map((c) => c.id);
  }
  for (const config of configs.filter((c) => ids.includes(c.id))) {
    try {
      const { desktopFile } = installLauncher(
        ctx.dataHome,
        {
          appId: config.id,
          name: config.name,
          icon: appIcon(config.icon, ctx.appsDir),
          schemes: config.protocols.map((p) => p.scheme),
        },
        ctx.runtime,
      );
      const schemes = config.protocols.map((p) => `${p.scheme}:`).join(' ');
      ctx.out(`Installed ${config.id}: ${desktopFile}${schemes ? ` (handles ${schemes})` : ''}`);
      const system = systemLauncher(ctx.dataDirs, config.id);
      if (system !== undefined) {
        ctx.out(`  It replaces the package's launcher ${system} for you; uninstall restores it.`);
      }
    } catch (err) {
      ctx.err(`${config.id}: ${(err as Error).message}`);
      failed++;
    }
  }
  await refreshCaches(ctx);
  return failed > 0 ? 1 : 0;
}

async function uninstall(apps: string[] | 'all', ctx: CommandContext): Promise<number> {
  const ids = apps === 'all' ? installedIds(ctx.dataHome) : apps;
  if (ids.length === 0) ctx.out('No launchers installed');
  for (const id of ids) {
    const removed = uninstallLauncher(ctx.dataHome, id);
    // A login entry for an app without a launcher would be a surprise; its data stays.
    if (isAutostartEnabled(ctx.configHome, id)) {
      setAutostart(ctx.configHome, false, { appId: id, name: id, icon: '' }, ctx.runtime);
      removed.push('autostart entry');
    }
    const system = systemLauncher(ctx.dataDirs, id);
    if (removed.length > 0) {
      ctx.out(`Removed ${id}: ${removed.length} file(s)`);
      if (system !== undefined) ctx.out(`  The package's launcher ${system} applies again.`);
    } else if (system !== undefined) {
      ctx.out(`${id}: installed by the system package (${system}), not by pwa4linux install`);
    } else {
      ctx.out(`${id}: not installed`);
    }
  }
  await refreshCaches(ctx);
  return 0;
}

async function defaultHandler(scheme: string, ctx: CommandContext): Promise<string | undefined> {
  const { ok, stdout } = await ctx.run('xdg-mime', [
    'query',
    'default',
    `x-scheme-handler/${scheme}`,
  ]);
  const value = stdout.trim();
  return ok && value !== '' ? value : undefined;
}

async function list(ctx: CommandContext): Promise<number> {
  for (const id of listBundledApps(ctx.appsDir)) {
    let config: AppConfig;
    try {
      config = load(id, ctx);
    } catch (err) {
      ctx.out(`${id}  (invalid config: ${(err as Error).message.split('\n')[0]})`);
      continue;
    }
    const user = isLauncherInstalled(ctx.dataHome, id);
    const system = systemLauncher(ctx.dataDirs, id) !== undefined;
    const flags = [
      ...(user ? ['installed'] : []),
      ...(system ? ['system'] : []),
      ...(user || system ? [] : ['not installed']),
      ...(config.demo ? ['demo'] : []),
      ...(isAutostartEnabled(ctx.configHome, id) ? ['autostart'] : []),
    ];
    const schemes: string[] = [];
    for (const { scheme } of config.protocols) {
      const isDefault = (await defaultHandler(scheme, ctx)) === `${desktopId(id)}.desktop`;
      schemes.push(`${scheme}:${isDefault ? ' (default)' : ''}`);
    }
    const handles = schemes.length > 0 ? `  handles ${schemes.join(', ')}` : '';
    ctx.out(`${id}  ${config.name}  [${flags.join(', ')}]${handles}`);
  }
  return 0;
}

/** Opt-in only (CLAUDE.md "Desktop integration"): the app never takes a default itself. */
async function setDefault(appId: string, scheme: string, ctx: CommandContext): Promise<number> {
  const config = load(appId, ctx);
  if (!config.protocols.some((p) => p.scheme === scheme)) {
    const known = config.protocols.map((p) => p.scheme).join(', ') || 'none';
    ctx.err(`${appId} does not handle ${scheme}: links (configured: ${known})`);
    return 1;
  }
  if (!isLauncherInstalled(ctx.dataHome, appId) && !systemLauncher(ctx.dataDirs, appId)) {
    ctx.err(`${appId} has no launcher yet, run: pwa4linux install ${appId}`);
    return 1;
  }
  const previous = await defaultHandler(scheme, ctx);
  const desktopFile = `${desktopId(appId)}.desktop`;
  const { ok } = await ctx.run('xdg-mime', ['default', desktopFile, `x-scheme-handler/${scheme}`]);
  if (!ok) {
    ctx.err('xdg-mime failed (is xdg-utils installed?)');
    return 1;
  }
  ctx.out(`${scheme}: links now open in ${config.name}`);
  if (previous !== undefined && previous !== desktopFile) {
    ctx.out(
      `Previous default: ${previous} (undo: xdg-mime default ${previous} x-scheme-handler/${scheme})`,
    );
  }
  return 0;
}

/** Runs a subcommand and returns the exit code. Config errors are reported, not thrown. */
export async function runCommand(command: Command, ctx: CommandContext): Promise<number> {
  try {
    switch (command.kind) {
      case 'help':
        ctx.out(USAGE);
        return 0;
      case 'install':
        return await install(command.apps, ctx);
      case 'uninstall':
        return await uninstall(command.apps, ctx);
      case 'list':
        return await list(ctx);
      case 'set-default':
        return await setDefault(command.appId, command.scheme, ctx);
    }
  } catch (err) {
    ctx.err((err as Error).message);
    return 1;
  }
}
