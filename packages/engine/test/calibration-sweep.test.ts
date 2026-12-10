import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  fileIo,
  isTrackedAndClean,
  parseSweepArgs,
  resultRows,
  runNode,
  substitute,
  sweep,
  type RunResult,
  type SweepIo,
} from '../calibration/sweep.ts';

const SOURCE = 'const A = 1;\nconst LIMIT = 40; // knob\nconst B = 2;\n';
const MATCH = 'LIMIT = (\\d+);';

const fakeIo = (runs: RunResult[], clean = true) => {
  const store: { file: Buffer } = { file: Buffer.from(SOURCE) };
  const seen: string[] = [];
  const lines: string[] = [];
  let tick = 0;
  const io: SweepIo = {
    read: () => store.file,
    write: (_file, data) => void (store.file = data),
    isClean: () => clean,
    run: () => {
      seen.push(store.file.toString());
      return Promise.resolve(runs.shift() ?? { code: 0, stdout: '', stderr: '' });
    },
    now: () => (tick += 1500),
    log: (line) => void lines.push(line),
  };
  return { io, store, seen, lines };
};

const options = (values: string[]) => ({
  file: 'f.ts',
  match: MATCH,
  values,
  simulateArgs: ['hold-bid', '--matches', '20'],
});

const table = (rate: string): RunResult => ({
  code: 0,
  stdout: `game hold-bid | matches 20\nlevel      rate\nnormal     ${rate}\n`,
  stderr: '',
});

describe('calibration sweep', () => {
  it('replaces only the capture', () => {
    expect(substitute(SOURCE, MATCH, '55')).toBe(SOURCE.replace('40', '55'));
  });

  it('refuses zero matches, two matches and a pattern without one capture group', () => {
    expect(() => substitute(SOURCE, 'NOPE = (\\d+)', '1')).toThrow('0 times');
    expect(() => substitute(SOURCE, 'const \\w = (\\d+)', '1')).toThrow('2 times');
    expect(() => substitute(SOURCE, 'LIMIT = \\d+', '1')).toThrow('one capture group');
    expect(() => substitute(SOURCE, '(L)(I)MIT', '1')).toThrow('one capture group');
  });

  it('writes each value, prints a line per value and restores the original bytes', async () => {
    const { io, store, seen, lines } = fakeIo([table('46.7%'), table('50.0%')]);
    expect(await sweep(options(['30', '60']), io)).toBe(true);
    expect(seen).toEqual([SOURCE.replace('40', '30'), SOURCE.replace('40', '60')]);
    expect(lines).toEqual([
      '30  normal     46.7%  1.5s',
      '60  normal     50.0%  1.5s',
      'restored f.ts',
    ]);
    expect(store.file.toString()).toBe(SOURCE);
  });

  it('restores after a failing child and reports it', async () => {
    const failing: RunResult = { code: 1, stdout: '', stderr: 'boom\nbad value' };
    const { io, store, lines } = fakeIo([failing, table('50.0%')]);
    expect(await sweep(options(['x', '60']), io)).toBe(false);
    expect(lines[0]).toContain('FAILED exit 1 bad value');
    expect(lines[1]).toContain('50.0%');
    expect(store.file.toString()).toBe(SOURCE);
  });

  it('restores when the run itself throws', async () => {
    const { io, store } = fakeIo([]);
    io.run = () => Promise.reject(new Error('spawn failed'));
    await expect(sweep(options(['30']), io)).rejects.toThrow('spawn failed');
    expect(store.file.toString()).toBe(SOURCE);
  });

  it('refuses a dirty file and a bad pattern without writing', async () => {
    const dirty = fakeIo([], false);
    await expect(sweep(options(['30']), dirty.io)).rejects.toThrow('clean tracked file');
    expect(dirty.seen).toEqual([]);
    const bad = fakeIo([]);
    await expect(sweep({ ...options(['30']), match: 'NOPE (\\d+)' }, bad.io)).rejects.toThrow();
    expect(bad.seen).toEqual([]);
  });

  it('splits the command line and reads the result rows', () => {
    expect(
      parseSweepArgs([
        'hold-bid',
        '--file',
        'a.ts',
        '--match',
        'x(\\d)',
        '--values',
        '1,2',
        '--seed',
        '11',
      ]),
    ).toEqual({
      file: 'a.ts',
      match: 'x(\\d)',
      values: ['1', '2'],
      simulateArgs: ['hold-bid', '--seed', '11'],
    });
    expect(() => parseSweepArgs(['hold-bid', '--file', 'a.ts'])).toThrow('--match');
    expect(resultRows('game x\nlevel rate\nbeginner 1%\nnormal 2%\n')).toEqual([
      'beginner 1%',
      'normal 2%',
    ]);
  });
});

// The same logic on real temporary files, with a real child process and a real git repository.
describe('calibration sweep on temporary files', () => {
  const root = mkdtempSync(join(tmpdir(), 'sweep-'));
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const repo = join(root, 'repo');
  const outside = join(root, 'outside');
  mkdirSync(repo);
  mkdirSync(outside);
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
      {
        cwd: repo,
        stdio: 'ignore',
      },
    );
  const target = join(repo, 'knob.ts');
  const child = join(repo, 'child.mjs');
  const bytes = Buffer.from(SOURCE);
  writeFileSync(target, bytes);
  // The child reports what the target holds while it runs, then fails.
  writeFileSync(
    child,
    `import { readFileSync } from 'node:fs';
console.error(readFileSync(${JSON.stringify(target)}, 'utf8').match(/LIMIT = (\\d+)/)[1]);
process.exit(3);`,
  );
  git('init', '-q');
  git('add', 'knob.ts');
  git('commit', '-q', '-m', 'init');
  const clean = (file: string) => isTrackedAndClean(file, repo);
  const sweepOptions = (file: string, values: string[]) => ({
    file,
    match: MATCH,
    values,
    simulateArgs: [],
  });

  it('writes each value on disk, survives a failing child and restores the original bytes', async () => {
    const lines: string[] = [];
    const io = {
      ...fileIo((args) => runNode(child, args), clean),
      log: (line: string) => lines.push(line),
    };
    expect(await sweep(sweepOptions(target, ['55', '70']), io)).toBe(false);
    expect(lines[0]).toMatch(/^55 {2}FAILED exit 3 55 /);
    expect(lines[1]).toMatch(/^70 {2}FAILED exit 3 70 /);
    expect(lines[2]).toBe(`restored ${target}`);
    expect(readFileSync(target).equals(bytes)).toBe(true);
  });

  it('refuses zero and two matches on the real file without touching it', async () => {
    const io = fileIo((args) => runNode(child, args), clean);
    await expect(
      sweep({ ...sweepOptions(target, ['1']), match: 'NOPE (\\d+)' }, io),
    ).rejects.toThrow('0 times');
    await expect(
      sweep({ ...sweepOptions(target, ['1']), match: 'const \\w = (\\d+)' }, io),
    ).rejects.toThrow('2 times');
    expect(readFileSync(target).equals(bytes)).toBe(true);
  });

  it('refuses a path outside the repository, an untracked file and a changed file', async () => {
    const io = fileIo((args) => runNode(child, args), clean);
    const stray = join(outside, 'stray.ts');
    writeFileSync(stray, SOURCE);
    expect(clean(stray)).toBe(false);
    await expect(sweep(sweepOptions(stray, ['55']), io)).rejects.toThrow('clean tracked file');
    expect(readFileSync(stray, 'utf8')).toBe(SOURCE);

    const untracked = join(repo, 'untracked.ts');
    writeFileSync(untracked, SOURCE);
    expect(clean(untracked)).toBe(false);

    writeFileSync(target, SOURCE + '// edit\n');
    expect(clean(target)).toBe(false);
    await expect(sweep(sweepOptions(target, ['55']), io)).rejects.toThrow('clean tracked file');
    expect(readFileSync(target, 'utf8')).toBe(SOURCE + '// edit\n');
    writeFileSync(target, bytes);
    expect(clean(target)).toBe(true);
  });
});
