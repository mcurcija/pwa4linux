import { execFile } from 'node:child_process';

export interface RunResult {
  ok: boolean;
  stdout: string;
}

/** Runs an external tool; never throws, a missing or failing tool is `ok: false`. */
export function run(command: string, args: string[]): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 10_000 }, (err, stdout) => {
      resolve({ ok: !err, stdout: String(stdout) });
    });
  });
}
