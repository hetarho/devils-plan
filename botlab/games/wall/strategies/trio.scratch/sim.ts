// Fast core-only three-seat simulator for the trio entry (scratch). Plays first board + duel entirely on core.ts.
//   node sim.ts --players trio,expert,expert --seeds 20 [--seed0 1] [--opening book|own] [--workers 2] [--out file]
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { appendFileSync } from 'node:fs';
import { DONE, SETUP, duelBoard, legalTurns, play, setupKinds, trioBoard, type Board, type Turn } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { seeded, type Random } from '../../../../kit/types.ts';

interface Strat {
  name: string;
  decide(board: Board, ctx: { seat: number; budgetMs: number; random: Random; memo: Record<string, unknown> }): Turn;
}

async function resolve(spec: string): Promise<Strat> {
  if (spec === 'expert') return { name: 'expert', decide: (b, c) => expertTurn(b, c.random) };
  const [file, query = ''] = spec.split('?');
  const path = (file as string).startsWith('x:') ? `./${(file as string).slice(2)}.ts` : `../${String(file)}.ts`;
  const mod = (await import(new URL(path, import.meta.url).href)) as {
    default: Strat | ((p: Record<string, string>) => Strat);
  };
  const made = typeof mod.default === 'function' ? mod.default(Object.fromEntries(new URLSearchParams(query))) : mod.default;
  return made;
}

const key = (t: Turn): string =>
  t.place !== undefined ? `P${String(t.place)}k${String(t.kind ?? -1)}` : `M${String(t.from)}>${String(t.to)}b${String(t.brk ?? -1)}w${String(t.wall)}`;

function book(board: Board, random: Random): Turn {
  const kinds = setupKinds(board);
  const pool = placements(board, board.turn).slice(0, 8);
  return { kind: kinds[Math.floor(random() * kinds.length)] as number, place: (pool[Math.floor(random() * pool.length)] as { cell: number }).cell };
}

interface GameOut {
  logs: unknown[];
  slow: number[];
  seed: number;
  players: string[];
  first: number[]; // first-board order (player index)
  points: number[]; // first-board points by player index
  duelWinner: number;
  duelLeader: number;
  survive: number[];
  ms: number[];
  maxMs: number[];
  n: number[];
  faults: number[];
  walls1: number;
}

async function game(specs: string[], seed: number, opening: string, noduel = false): Promise<GameOut> {
  const strats = await Promise.all(specs.map(resolve));
  const bookR = seeded(seed * 7919 + 13);
  const fallback = seeded(seed * 104729 + 7);
  const randoms = specs.map((_, i) => seeded(seed * 31 + i * 977 + 1));
  const memos = specs.map(() => ({}) as Record<string, unknown>);
  const ms = [0, 0, 0];
  const maxMs = [0, 0, 0];
  const n = [0, 0, 0];
  const faults = [0, 0, 0];
  const slow = [0, 0, 0];
  const run = (board: Board, who: number[]): void => {
    while (board.phase !== DONE) {
      const p = who[board.turn] as number;
      let turn: Turn;
      if (board.phase === SETUP && opening === 'book') turn = book(board, bookR);
      else {
        const legal = legalTurns(board);
        const t0 = performance.now();
        let chosen: Turn | null = null;
        try {
          chosen = (strats[p] as Strat).decide(board, { seat: board.turn, budgetMs: 100, random: randoms[p] as Random, memo: memos[p] as Record<string, unknown> });
        } catch (e) {
          if (process.env.BOTLAB_DEBUG) console.error(e);
        }
        const took = performance.now() - t0;
        ms[p] += took;
        n[p] += 1;
        if (took > (maxMs[p] as number)) maxMs[p] = took;
        if (took > 200) slow[p] += 1;
        const k = chosen ? key(chosen) : '';
        const m = legal.find((o) => key(o) === k) ?? (chosen?.place !== undefined && chosen.kind === undefined ? legal.find((o) => o.place === chosen?.place) : undefined);
        if (!m) {
          faults[p] += 1;
          turn = legal[Math.floor(fallback() * legal.length)] as Turn;
        } else turn = m;
      }
      play(board, turn);
    }
  };
  const b1 = trioBoard();
  run(b1, [0, 1, 2]);
  const r1 = b1.result as NonNullable<Board['result']>;
  const order = r1.order;
  const leader = order[1] as number;
  const follower = order[2] as number;
  let winner = follower;
  if (!noduel) {
    const duel = duelBoard(0);
    run(duel, [leader, follower]);
    winner = ((duel.result as NonNullable<Board['result']>).order[0] as number) === 0 ? leader : follower;
  }
  const survive = [0, 0, 0];
  survive[order[0] as number] = 1;
  survive[winner] = 1;
  return { logs: memos.map((m) => (m as { log?: unknown }).log ?? null), slow, seed, players: specs, first: order, points: r1.points, duelWinner: winner, duelLeader: leader, survive, ms, maxMs, n, faults, walls1: b1.built };
}

interface Job { specs: string[]; seed: number; shift: number; opening: string; noduel: boolean }

if (!isMainThread) {
  const jobs = workerData as Job[];
  for (const job of jobs) {
    const players = [0, 1, 2].map((s) => job.specs[(s + job.shift) % 3] as string);
    const out = await game(players, job.seed, job.opening, job.noduel);
    parentPort?.postMessage({ job, out });
  }
} else {
  const args = new Map<string, string>();
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) args.set((argv[i] as string).replace(/^--/, ''), argv[i + 1] as string);
  const specs = (args.get('players') ?? 'expert,expert,expert').split(',');
  const seeds = Number(args.get('seeds') ?? 10);
  const seed0 = Number(args.get('seed0') ?? 1);
  const opening = args.get('opening') ?? 'book';
  const workers = Number(args.get('workers') ?? 2);
  const out = args.get('out');
  const jobs: Job[] = [];
  const shifts = Number(args.get('shifts') ?? 3);
  for (let s = 0; s < seeds; s += 1) for (let shift = 0; shift < shifts; shift += 1) jobs.push({ specs, seed: seed0 + s, shift, opening, noduel: args.get('noduel') === '1' });
  const buckets: Job[][] = Array.from({ length: workers }, () => []);
  jobs.forEach((j, i) => buckets[i % workers]?.push(j));
  const slots = specs.map(() => ({ games: 0, survive: 0, first: 0, second: 0, third: 0, duelLead: 0, duelLeadWin: 0, duelFollow: 0, duelFollowWin: 0, ms: 0, n: 0, max: 0, faults: 0, slow: 0, seatFirst: [0, 0, 0], seatGames: [0, 0, 0], pts: 0 }));
  const t0 = Date.now();
  let done = 0;
  await Promise.all(
    buckets.map(
      (bucket) =>
        new Promise<void>((resolveP, reject) => {
          const w = new Worker(new URL(import.meta.url), { workerData: bucket });
          w.on('message', ({ job, out: g }: { job: Job; out: GameOut }) => {
            done += 1;
            if (out) appendFileSync(out, `${JSON.stringify({ shift: job.shift, ...g })}\n`);
            for (let seat = 0; seat < 3; seat += 1) {
              const slot = slots[(seat + job.shift) % 3] as (typeof slots)[number];
              slot.games += 1;
              slot.survive += g.survive[seat] as number;
              const place = g.first.indexOf(seat);
              if (place === 0) slot.first += 1;
              if (place === 1) slot.second += 1;
              if (place === 2) slot.third += 1;
              slot.seatGames[seat] += 1;
              if (place === 0) slot.seatFirst[seat] += 1;
              if (place === 1) { slot.duelLead += 1; if (g.duelWinner === seat) slot.duelLeadWin += 1; }
              if (place === 2) { slot.duelFollow += 1; if (g.duelWinner === seat) slot.duelFollowWin += 1; }
              slot.ms += g.ms[seat] as number;
              slot.n += g.n[seat] as number;
              slot.max = Math.max(slot.max, g.maxMs[seat] as number);
              slot.faults += g.faults[seat] as number;
              slot.slow += g.slow[seat] as number;
              slot.pts += g.points[seat] as number;
            }
            if (done % Math.max(1, Math.floor(jobs.length / 5)) === 0) process.stderr.write(`  ${String(done)}/${String(jobs.length)} ${String(Math.round((Date.now() - t0) / 1000))}s\n`);
          });
          w.on('error', reject);
          w.on('exit', () => resolveP());
        }),
    ),
  );
  const pct = (a: number, b: number): string => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
  console.log(`players ${specs.join(',')} seeds ${String(seed0)}..${String(seed0 + seeds - 1)} opening ${opening}  (${String(Math.round((Date.now() - t0) / 1000))}s)`);
  console.log('slot player                 games survive first  second third  duelLead(win) duelFollow(win) firstBySeat(0/1/2)  pts   ms   max faults');
  slots.forEach((s, i) => {
    console.log(
      `${String(i + 1)}    ${(specs[i] as string).padEnd(22)} ${String(s.games).padStart(5)} ${pct(s.survive, s.games).padStart(6)} ${pct(s.first, s.games).padStart(6)} ${pct(s.second, s.games).padStart(6)} ${pct(s.third, s.games).padStart(6)}  ${String(s.duelLead).padStart(3)}(${pct(s.duelLeadWin, s.duelLead)})  ${String(s.duelFollow).padStart(3)}(${pct(s.duelFollowWin, s.duelFollow)})   ${s.seatFirst.map((f, k) => pct(f, s.seatGames[k] as number)).join('/')}  ${(s.pts / s.games).toFixed(1)} ${(s.ms / Math.max(1, s.n)).toFixed(1)} ${s.max.toFixed(0)} ${String(s.faults)} >200ms:${String(s.slow)}`,
    );
  });
}
