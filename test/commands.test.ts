import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { autostartFile, setAutostart } from '../src/autostart';
import { runCommand, type CommandContext } from '../src/commands';
import { isLauncherInstalled, launcherFile } from '../src/launchers';

const repoApps = path.resolve(__dirname, '..', 'apps');

let root: string;
let ctx: CommandContext;
let out: string[];
let errors: string[];
let calls: string[][];
/** Current x-scheme-handler defaults, as xdg-mime would report them. */
let defaults: Map<string, string>;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'pwa4linux-commands-'));
  out = [];
  errors = [];
  calls = [];
  defaults = new Map();
  ctx = {
    appsDir: repoApps,
    userDir: path.join(root, 'config', 'pwa4linux'),
    configHome: path.join(root, 'config'),
    dataHome: path.join(root, 'data'),
    runtime: { execPath: '/opt/p/pwa4linux', appPath: '/opt/p', isPackaged: true },
    run: async (command, args) => {
      calls.push([command, ...args]);
      if (command === 'xdg-mime' && args[0] === 'query') {
        return { ok: true, stdout: (defaults.get(args[2]!) ?? '') + '\n' };
      }
      if (command === 'xdg-mime' && args[0] === 'default') defaults.set(args[2]!, args[1]!);
      return { ok: true, stdout: '' };
    },
    out: (line) => out.push(line),
    err: (line) => errors.push(line),
  };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('install', () => {
  it('--all installs the real apps and skips demos', async () => {
    expect(await runCommand({ kind: 'install', apps: 'all' }, ctx)).toBe(0);
    expect(isLauncherInstalled(ctx.dataHome, 'teams')).toBe(true);
    expect(isLauncherInstalled(ctx.dataHome, 'outlook')).toBe(true);
    expect(isLauncherInstalled(ctx.dataHome, 'pwademo')).toBe(false);
    expect(out[0]).toMatch(/^Skipping demo apps: .*pwademo/);
    const outlook = readFileSync(launcherFile(ctx.dataHome, 'outlook'), 'utf8');
    expect(outlook).toContain('MimeType=x-scheme-handler/mailto;\n');
    expect(calls.map((c) => c[0])).toContain('update-desktop-database');
    // Installing never takes over a default handler.
    expect(calls.some((c) => c[0] === 'xdg-mime' && c[1] === 'default')).toBe(false);
  });

  it('installs a demo app by name', async () => {
    expect(await runCommand({ kind: 'install', apps: ['pwademo'] }, ctx)).toBe(0);
    expect(isLauncherInstalled(ctx.dataHome, 'pwademo')).toBe(true);
  });

  it('reports an unknown app and still installs the others', async () => {
    expect(await runCommand({ kind: 'install', apps: ['nope', 'teams'] }, ctx)).toBe(1);
    expect(errors[0]).toMatch(/^nope: Unknown app/);
    expect(isLauncherInstalled(ctx.dataHome, 'teams')).toBe(true);
  });

  it('reports an invalid user override', async () => {
    mkdirSync(ctx.userDir, { recursive: true });
    writeFileSync(path.join(ctx.userDir, 'teams.json'), '{"tray": {"oops": 1}}');
    expect(await runCommand({ kind: 'install', apps: ['teams'] }, ctx)).toBe(1);
    expect(errors[0]).toContain('tray.oops: unknown key');
  });
});

describe('uninstall', () => {
  it('--all removes installed launchers and their autostart entries', async () => {
    await runCommand({ kind: 'install', apps: ['teams', 'outlook'] }, ctx);
    const app = { appId: 'teams', name: 'Teams', icon: 'i' };
    setAutostart(ctx.configHome, true, app, ctx.runtime);
    expect(await runCommand({ kind: 'uninstall', apps: 'all' }, ctx)).toBe(0);
    expect(isLauncherInstalled(ctx.dataHome, 'teams')).toBe(false);
    expect(isLauncherInstalled(ctx.dataHome, 'outlook')).toBe(false);
    expect(() => readFileSync(autostartFile(ctx.configHome, 'teams'))).toThrow();
  });

  it('says when an app was not installed', async () => {
    await runCommand({ kind: 'uninstall', apps: ['teams'] }, ctx);
    expect(out).toEqual(['teams: not installed']);
  });
});

describe('set-default', () => {
  it('needs an installed launcher', async () => {
    const cmd = { kind: 'set-default', appId: 'outlook', scheme: 'mailto' } as const;
    expect(await runCommand(cmd, ctx)).toBe(1);
    expect(errors[0]).toContain('pwa4linux install outlook');
  });

  it('refuses schemes the app does not handle', async () => {
    await runCommand({ kind: 'install', apps: ['teams'] }, ctx);
    const cmd = { kind: 'set-default', appId: 'teams', scheme: 'mailto' } as const;
    expect(await runCommand(cmd, ctx)).toBe(1);
    expect(errors[0]).toBe('teams does not handle mailto: links (configured: msteams)');
  });

  it('sets the default and shows how to undo it', async () => {
    defaults.set('x-scheme-handler/mailto', 'thunderbird.desktop');
    await runCommand({ kind: 'install', apps: ['outlook'] }, ctx);
    const cmd = { kind: 'set-default', appId: 'outlook', scheme: 'mailto' } as const;
    expect(await runCommand(cmd, ctx)).toBe(0);
    expect(defaults.get('x-scheme-handler/mailto')).toBe('pwa4linux-outlook.desktop');
    expect(out.at(-1)).toContain('xdg-mime default thunderbird.desktop x-scheme-handler/mailto');
  });
});

describe('list', () => {
  it('shows install state, demo flag and default handlers', async () => {
    await runCommand({ kind: 'install', apps: ['outlook'] }, ctx);
    defaults.set('x-scheme-handler/mailto', 'pwa4linux-outlook.desktop');
    out = [];
    expect(await runCommand({ kind: 'list' }, ctx)).toBe(0);
    expect(out).toContain('outlook  Microsoft Outlook  [installed]  handles mailto: (default)');
    expect(out).toContain('teams  Microsoft Teams  [not installed]  handles msteams:');
    expect(out.find((l) => l.startsWith('pwademo'))).toContain('[not installed, demo]');
  });
});
