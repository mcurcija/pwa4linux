// Entry: `pwa4linux <command> …` manages launchers; anything else runs an app (app.ts).

import { app } from 'electron';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { runApp } from './app';
import { CliError, parseCommand, userArgs, type Command } from './cli';
import { runCommand, type RunResult } from './commands';
import { systemDataDirs, userDataHome } from './launchers';

function run(command: string, args: string[]): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 10_000 }, (err, stdout) => {
      resolve({ ok: !err, stdout: String(stdout) });
    });
  });
}

/** Runs a subcommand without windows, single-instance lock or per-app userData. */
function runSubcommand(command: Command): void {
  const configHome = app.getPath('appData'); // $XDG_CONFIG_HOME or ~/.config
  const dataHome = userDataHome(process.env, app.getPath('home'));
  runCommand(command, {
    appsDir: path.join(app.getAppPath(), 'apps'),
    userDir: path.join(configHome, 'pwa4linux'),
    configHome,
    dataHome,
    dataDirs: systemDataDirs(process.env),
    tmpDirs: [os.tmpdir(), ...(process.env.TMPDIR ? [process.env.TMPDIR] : [])],
    runtime: {
      execPath: process.execPath,
      appPath: app.getAppPath(),
      isPackaged: app.isPackaged,
      appImage: process.env.APPIMAGE,
    },
    run,
    out: (line) => console.log(line),
    err: (line) => console.error(`pwa4linux: ${line}`),
  })
    .then((code) => app.exit(code))
    .catch((err: Error) => {
      console.error(`pwa4linux: ${err.message}`);
      app.exit(1);
    });
}

let command: Command | undefined | 'invalid';
try {
  command = parseCommand(userArgs(process.argv, process.defaultApp === true));
} catch (err) {
  if (!(err instanceof CliError)) throw err;
  console.error(`pwa4linux: ${err.message}`);
  command = 'invalid';
}

if (command === 'invalid') app.exit(2);
else if (command) runSubcommand(command);
else runApp();
