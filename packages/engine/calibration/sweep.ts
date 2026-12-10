/// <reference types="node" />
// Calibration sweep: measure several values of one knob in a single command (T357).
// Usage: pnpm calibrate:sweep <game> --file <repo path> --match '<regex with one capture group>' --values a,b,c
//   [simulate flags]
// For each value the capture of the pattern in the file is replaced, `simulate.ts` runs in a child process with the
// remaining arguments, and one line is printed: the value, the bot result rows simulate reports, the seconds taken.
// The file is restored to its original bytes at the end, on failure, and on SIGINT and SIGTERM. It never commits and
// writes nothing but that one file; it refuses a file with uncommitted changes so a restore can drop no one's edit.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface SweepOptions {
  file: string;
  match: string;
  values: string[];
  /** Arguments passed through to simulate.ts: the game and its flags. */
  simulateArgs: string[];
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** The outside world of a sweep: the file, git, the child process, the clock and the output. */
export interface SweepIo {
  read(file: string): Buffer;
  write(file: string, data: Buffer): void;
  isClean(file: string): boolean;
  run(args: string[]): Promise<RunResult>;
  now(): number;
  log(line: string): void;
}

/** Split the command line into the sweep's own options and the arguments simulate receives. */
export const parseSweepArgs = (argv: string[]): SweepOptions => {
  const own: Record<string, string> = {};
  const simulateArgs: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? '';
    if (arg === '--file' || arg === '--match' || arg === '--values') {
      const value = argv[++index];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      own[arg.slice(2)] = value;
    } else simulateArgs.push(arg);
  }
  const { file, match, values } = own;
  if (!file) throw new Error('--file <repo path> is required');
  if (!match) throw new Error('--match <regex with one capture group> is required');
  if (!values) throw new Error('--values a,b,c is required');
  const list = values.split(',').filter((entry) => entry !== '');
  if (list.length === 0) throw new Error('--values holds no value');
  if (simulateArgs.length === 0) throw new Error('name the game to simulate, e.g. hold-bid');
  return { file, match, values: list, simulateArgs };
};

/** The source with the pattern's one capture replaced by `value`; refuses unless the pattern matches exactly once. */
export const substitute = (source: string, pattern: string, value: string): string => {
  if (new RegExp(`${pattern}|`).exec('')?.length !== 2) {
    throw new Error('--match needs exactly one capture group');
  }
  const found = [...source.matchAll(new RegExp(pattern, 'dg'))];
  if (found.length !== 1) {
    throw new Error(
      `--match must match exactly once in the file, it matched ${String(found.length)} times`,
    );
  }
  const span = (found[0] as RegExpMatchArray & { indices: [number, number][] }).indices[1];
  if (!span) throw new Error('the capture group did not take part in the match');
  return source.slice(0, span[0]) + value + source.slice(span[1]);
};

/** The bot result rows of simulate's table: the lines after its `level …` header. */
export const resultRows = (stdout: string): string[] => {
  const lines = stdout.split('\n').map((line) => line.trim());
  const header = lines.findIndex((line) => line.startsWith('level'));
  return (header < 0 ? [] : lines.slice(header + 1)).filter((line) => line !== '');
};

/** Run the sweep; the file is restored whatever happens. Returns false when any value's run failed. */
export const sweep = async (options: SweepOptions, io: SweepIo): Promise<boolean> => {
  const original = io.read(options.file);
  const text = original.toString('utf8');
  // Fail on a bad pattern before anything is written.
  substitute(text, options.match, options.values[0] ?? '');
  if (!io.isClean(options.file)) {
    throw new Error(
      `${options.file} is untracked, outside the repository or has uncommitted changes; only a clean tracked file can be swept`,
    );
  }
  let ok = true;
  try {
    for (const value of options.values) {
      io.write(options.file, Buffer.from(substitute(text, options.match, value), 'utf8'));
      const started = io.now();
      const result = await io.run(options.simulateArgs);
      const seconds = ((io.now() - started) / 1000).toFixed(1);
      if (result.code !== 0) {
        ok = false;
        const reason = result.stderr.trim().split('\n').pop() ?? '';
        io.log(`${value}  FAILED exit ${String(result.code)} ${reason}  ${seconds}s`);
        continue;
      }
      io.log(`${value}  ${resultRows(result.stdout).join(' | ')}  ${seconds}s`);
    }
  } finally {
    io.write(options.file, original);
    io.log(`restored ${options.file}`);
  }
  return ok;
};

/** True only for a file git tracks, inside the repository at `cwd`, with no uncommitted change. A git failure, such as
 *  a path outside the repository, or an untracked file counts as not clean, so the sweep refuses it. */
export const isTrackedAndClean = (file: string, cwd = process.cwd()): boolean => {
  const git = (...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const tracked = git('ls-files', '--error-unmatch', '--', file);
  if (tracked.status !== 0) return false;
  const status = git('status', '--porcelain', '--', file);
  return status.status === 0 && status.stdout.trim() === '';
};

/** Run `node <script> <args>` in a child process and collect its output. */
export const runNode = (
  script: string,
  args: string[],
  onChild: (child: ChildProcess | null) => void = () => undefined,
): Promise<RunResult> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    onChild(child);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      onChild(null);
      resolve({ code, stdout, stderr });
    });
  });

/** The sweep's file access, clock and output, with the file and the child process left to the caller. */
export const fileIo = (
  run: SweepIo['run'],
  isClean: SweepIo['isClean'] = (file) => isTrackedAndClean(file),
): SweepIo => ({
  read: (file) => readFileSync(file),
  write: (file, data) => {
    writeFileSync(file, data);
  },
  isClean,
  run,
  now: () => performance.now(),
  log: (line) => {
    console.log(line);
  },
});

const main = async (argv: string[]) => {
  const options = parseSweepArgs(argv);
  let child: ChildProcess | null = null;
  const simulate = fileURLToPath(new URL('./simulate.ts', import.meta.url));
  const io = fileIo((args) => runNode(simulate, args, (next) => (child = next)));
  const original = io.read(options.file);
  const stop = (signal: NodeJS.Signals, code: number) =>
    process.once(signal, () => {
      child?.kill();
      io.write(options.file, original);
      io.log(`restored ${options.file} (${signal})`);
      process.exit(code);
    });
  stop('SIGINT', 130);
  stop('SIGTERM', 143);
  process.exitCode = (await sweep(options, io)) ? 0 : 1;
};

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(realpathSync(entry)).href) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
