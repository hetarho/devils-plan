// In-process self-play for tuning: core-only games on two worker threads (never more), mirrored openings.
//   duel: one opening (book placements from a seed) played twice, the candidate leading once and following once.
//   trio: one seed played three times, the candidate in each room seat against two copies of the opponent.
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { DONE, SETUP, duelBoard, play, setupKinds, trioBoard, type Board, type Turn } from '../../core.ts';
import { placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import { configOf, tunedTurn, type Config } from '../tuned.ts';

export type Params = Record<string, string>;
export interface Job {
  game: 'duel' | 'trio';
  a: Params;
  b: Params;
  seed: number;
  opening: 'book' | 'own';
  /** trio: stop after the first board (survival then counts first places only). */
  firstOnly?: boolean;
}
/** duel: A's score in the two games (0..2). trio: survivals of A over the three seats (0..3) and firsts (0..3). */
export interface Outcome {
  score: number;
  /** duel: A's points minus B's over the two games. */
  margin: number;
  first: number;
  ms: number;
  decisions: number;
  maxMs: number;
}

// ---------- worker side ----------
const configs = new Map<string, Config>();
const cfgOf = (params: Params): Config => {
  const key = JSON.stringify(params);
  let cfg = configs.get(key);
  if (!cfg) {
    cfg = configOf(params);
    configs.set(key, cfg);
  }
  return cfg;
};
const memo = new Map<string, Map<string, Turn>>();
const posKey = (board: Board): string => {
  let walls = '';
  for (let i = 0; i < board.walls.length; i += 7) {
    let bits = 0;
    for (let j = 0; j < 7 && i + j < board.walls.length; j += 1) bits |= (board.walls[i + j] as number) << j;
    walls += String.fromCharCode(48 + bits);
  }
  return `${board.cell.join(',')}|${board.owner.join('')}${board.kind.join('')}|${board.breaker.map(Number).join('')}|${String(board.turn)}|${walls}`;
};

let spent = 0;
let made = 0;
let worst = 0;
/** A player: its params, and whether to time it. Deterministic players' move turns are cached per position. */
function decide(board: Board, params: Params, random: () => number, timed: boolean): Turn {
  const cfg = cfgOf(params);
  if (board.phase === SETUP || Number.isFinite(cfg.guardMs)) return tunedTurn(board, random, cfg);
  const id = JSON.stringify(params);
  let cache = memo.get(id);
  if (!cache) {
    cache = new Map();
    memo.set(id, cache);
  }
  const key = posKey(board);
  const hit = cache.get(key);
  if (hit && !timed) return hit;
  const t = performance.now();
  const turn = tunedTurn(board, random, cfg);
  const took = performance.now() - t;
  if (timed) {
    spent += took;
    made += 1;
    if (took > worst) worst = took;
  }
  if (cache.size > 300000) cache.clear();
  cache.set(key, turn);
  return turn;
}

function bookTurn(board: Board, book: () => number): Turn {
  const kinds = setupKinds(board);
  const pool = placements(board, board.turn).slice(0, 8);
  return {
    kind: kinds[Math.floor(book() * kinds.length)] as number,
    place: (pool[Math.floor(book() * pool.length)] as { cell: number }).cell,
  };
}

/** Plays a board to the end; `seatParams[position]` moves each seat. Returns the result order. */
function playOut(board: Board, seatParams: Params[], randoms: (() => number)[], opening: string, book: () => number, focus: number): number[] {
  while (board.phase !== DONE) {
    const seat = board.turn;
    const turn =
      board.phase === SETUP && opening === 'book'
        ? bookTurn(board, book)
        : decide(board, seatParams[seat] as Params, randoms[seat] as () => number, seat === focus);
    play(board, turn);
  }
  return (board.result as { order: number[] }).order;
}

function runDuel(job: Job): Outcome {
  let score = 0;
  let margin = 0;
  for (const aSeat of [0, 1]) {
    const board = duelBoard(0);
    const book = seeded(job.seed * 7919 + 13);
    const players = aSeat === 0 ? [job.a, job.b] : [job.b, job.a];
    const randoms = [seeded(job.seed * 31 + 1), seeded(job.seed * 31 + 978)];
    playOut(board, players, randoms, job.opening, book, aSeat);
    const r = board.result as { order: number[]; points: number[]; biggest: number[] };
    const tie = r.points[0] === r.points[1] && r.biggest[0] === r.biggest[1];
    score += tie ? 0.5 : r.order[0] === aSeat ? 1 : 0;
    margin += (r.points[aSeat] as number) - (r.points[1 - aSeat] as number);
  }
  return { score, margin, first: 0, ms: 0, decisions: 0, maxMs: 0 };
}

function runTrio(job: Job): Outcome {
  let score = 0;
  let first = 0;
  for (let aSeat = 0; aSeat < 3; aSeat += 1) {
    const room = [0, 1, 2].map((seat) => (seat === aSeat ? job.a : job.b));
    const book = seeded(job.seed * 7919 + 13);
    const randoms = [0, 1, 2].map((seat) => seeded(job.seed * 31 + seat * 977 + 1));
    const board = trioBoard();
    const order = playOut(board, room, randoms, job.opening, book, aSeat);
    if (order[0] === aSeat) {
      score += 1;
      first += 1;
      continue;
    }
    if (job.firstOnly) continue;
    const rest = [order[1] as number, order[2] as number].sort((x, y) => x - y);
    const leader = rest.indexOf(order[1] as number);
    const duel = duelBoard(leader);
    const duelOrder = playOut(
      duel,
      rest.map((seat) => room[seat] as Params),
      rest.map((seat) => randoms[seat] as () => number),
      job.opening,
      book,
      rest.indexOf(aSeat),
    );
    if (rest[duelOrder[0] as number] === aSeat) score += 1;
  }
  return { score, margin: 0, first, ms: 0, decisions: 0, maxMs: 0 };
}

if (!isMainThread && parentPort) {
  const port = parentPort;
  port.on('message', (jobs: Job[]) => {
    const out = jobs.map((job) => {
      spent = 0;
      made = 0;
      worst = 0;
      const result = job.game === 'duel' ? runDuel(job) : runTrio(job);
      return { ...result, ms: spent, decisions: made, maxMs: worst };
    });
    port.postMessage(out);
  });
}

// ---------- main side ----------
let workers: Worker[] = [];
export function start(count = 2): void {
  if (workers.length) return;
  workers = Array.from({ length: Math.min(2, count) }, () => new Worker(new URL(import.meta.url)));
}
export function stop(): void {
  for (const worker of workers) void worker.terminate();
  workers = [];
}

/** Runs jobs over the workers in small batches; results in job order. */
export async function runJobs(jobs: Job[], batch = 4): Promise<Outcome[]> {
  start();
  const results: Outcome[] = Array(jobs.length);
  let next = 0;
  await Promise.all(
    workers.map(
      (worker) =>
        new Promise<void>((resolve) => {
          const feed = (): void => {
            if (next >= jobs.length) {
              worker.off('message', onMessage);
              resolve();
              return;
            }
            const at = next;
            const slice = jobs.slice(at, at + batch);
            next += slice.length;
            pending = at;
            worker.postMessage(slice);
          };
          let pending = 0;
          const onMessage = (out: Outcome[]): void => {
            out.forEach((result, index) => {
              results[pending + index] = result;
            });
            feed();
          };
          worker.on('message', onMessage);
          feed();
        }),
    ),
  );
  return results;
}

export interface Score {
  mean: number;
  /** Mean point margin per game (duel). */
  margin: number;
  se: number;
  n: number;
  firstRate: number;
  ms: number;
  maxMs: number;
}

/** Candidate `a` against `b` over openings seed0..seed0+n-1: mean score per game, paired standard error. */
export async function measure(
  game: 'duel' | 'trio',
  a: Params,
  b: Params,
  seeds: number[],
  opening: 'book' | 'own' = 'book',
  firstOnly = false,
): Promise<Score> {
  const outs = await runJobs(seeds.map((seed) => ({ game, a, b, seed, opening, firstOnly })));
  const per = game === 'duel' ? 2 : 3;
  const xs = outs.map((o) => o.score / per);
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  const variance = xs.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, xs.length - 1);
  const decisions = outs.reduce((s, o) => s + o.decisions, 0);
  return {
    mean,
    margin: outs.reduce((s, o) => s + o.margin, 0) / (xs.length * per),
    se: Math.sqrt(variance / xs.length),
    n: xs.length * per,
    firstRate: outs.reduce((s, o) => s + o.first, 0) / (xs.length * per),
    ms: decisions ? outs.reduce((s, o) => s + o.ms, 0) / decisions : 0,
    maxMs: Math.max(...outs.map((o) => o.maxMs)),
  };
}

export const range = (from: number, count: number): number[] => Array.from({ length: count }, (_, i) => from + i);
export const parse = (text: string): Params => Object.fromEntries(new URLSearchParams(text));
