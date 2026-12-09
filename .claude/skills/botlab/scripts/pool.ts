// Runs match specs across worker processes and returns the results in spec order.
// A match that returns nothing within the time limit (a strategy stuck in a loop cannot be stopped from inside its
// own process) is voided: its worker is killed, the match comes back with `error: 'hung: …'`, and a fresh worker
// takes over what is left. Limit: `timeoutMs`, or BOTLAB_MATCH_TIMEOUT_MS, default 300 s.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { availableParallelism } from 'node:os';
import type { MatchResult, MatchSpec } from './types.ts';

export async function runMatches(
  specs: readonly MatchSpec[],
  options: { workers?: number; timeoutMs?: number; onResult?: (result: MatchResult, done: number, total: number) => void } = {},
): Promise<MatchResult[]> {
  const workers = Math.max(1, Math.min(options.workers ?? Math.max(1, availableParallelism() - 2), specs.length));
  const limit = options.timeoutMs ?? Number(process.env.BOTLAB_MATCH_TIMEOUT_MS ?? '300000');
  const results = new Map<string, MatchResult>();
  let next = 0;
  let done = 0;
  const record = (result: MatchResult): void => {
    results.set(result.id, result);
    done += 1;
    options.onResult?.(result, done, specs.length);
  };
  const launch = (): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [new URL('./worker.ts', import.meta.url).pathname], {
        stdio: ['pipe', 'pipe', 'inherit'],
      });
      let current: MatchSpec | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let hung = false;
      const feed = (): void => {
        if (next >= specs.length) {
          current = null;
          child.stdin.end();
          return;
        }
        current = specs[next] as MatchSpec;
        next += 1;
        child.stdin.write(`${JSON.stringify(current)}\n`);
        timer = setTimeout(() => {
          hung = true;
          child.kill('SIGKILL');
        }, limit);
      };
      createInterface({ input: child.stdout }).on('line', (line) => {
        if (timer) clearTimeout(timer);
        record(JSON.parse(line) as MatchResult);
        feed();
      });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (timer) clearTimeout(timer);
        if (hung && current) {
          const spec: MatchSpec = current;
          record({
            id: spec.id,
            game: spec.game,
            players: [...spec.players],
            seed: spec.seed,
            opening: spec.opening,
            score: [],
            detail: {},
            decisions: [],
            meanMs: [],
            maxMs: [],
            faults: [],
            error: `hung: no result within ${String(Math.round(limit / 1000))} s (worker killed)`,
          } as unknown as MatchResult);
          launch().then(resolve, reject);
          return;
        }
        if (code === 0) resolve();
        else reject(new Error(`worker exited ${String(code)}`));
      });
      feed();
    });
  await Promise.all(Array.from({ length: workers }, launch));
  return specs.map((spec) => results.get(spec.id) as MatchResult);
}
