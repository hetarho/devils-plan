// Core-only duel: strategy A vs expert, both seat orders per seed, opening book|own. Reports A's score by role.
//   node duelsim.ts --a trio --pairs 20 [--seed0 1] [--opening book] [--workers 2]
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { DONE, SETUP, duelBoard, legalTurns, play, setupKinds, type Board, type Turn } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { seeded, type Random } from '../../../../kit/types.ts';

interface Strat { decide(board: Board, ctx: { seat: number; budgetMs: number; random: Random; memo: Record<string, unknown> }): Turn }
async function resolve(spec: string): Promise<Strat> {
  if (spec === 'expert') return { decide: (b, c) => expertTurn(b, c.random) };
  const [file, query = ''] = spec.split('?');
  const mod = (await import(new URL(`../${String(file)}.ts`, import.meta.url).href)) as { default: Strat | ((p: Record<string, string>) => Strat) };
  return typeof mod.default === 'function' ? mod.default(Object.fromEntries(new URLSearchParams(query))) : mod.default;
}
const key = (t: Turn): string => t.place !== undefined ? `P${String(t.place)}k${String(t.kind ?? -1)}` : `M${String(t.from)}>${String(t.to)}b${String(t.brk ?? -1)}w${String(t.wall)}`;
function book(board: Board, random: Random): Turn {
  const kinds = setupKinds(board);
  const pool = placements(board, board.turn).slice(0, 8);
  return { kind: kinds[Math.floor(random() * kinds.length)] as number, place: (pool[Math.floor(random() * pool.length)] as { cell: number }).cell };
}
if (!isMainThread) {
  const { a, jobs, opening } = workerData as { a: string; jobs: [number, number][]; opening: string };
  for (const [seed, aSeat] of jobs) {
    const strat = await resolve(a);
    const b = duelBoard(0);
    const bk = seeded(seed * 7919 + 13);
    const rr = [seeded(seed * 31 + 1), seeded(seed * 31 + 978)];
    const memo = {};
    let ms = 0, n = 0, max = 0, faults = 0;
    while (b.phase !== DONE) {
      let t: Turn;
      if (b.phase === SETUP && opening === 'book') t = book(b, bk);
      else if (b.turn === aSeat) {
        const t0 = performance.now();
        const c = strat.decide(b, { seat: b.turn, budgetMs: 100, random: rr[b.turn] as Random, memo });
        const took = performance.now() - t0; ms += took; n += 1; max = Math.max(max, took);
        const legal = legalTurns(b);
        const m = legal.find((o) => key(o) === key(c)) ?? (c.place !== undefined ? legal.find((o) => o.place === c.place) : undefined);
        if (!m) { faults += 1; t = legal[0] as Turn; } else t = m;
      } else t = expertTurn(b, rr[b.turn] as Random);
      play(b, t);
    }
    const res = b.result as NonNullable<Board['result']>;
    const tie = res.points[0] === res.points[1] && res.biggest[0] === res.biggest[1];
    const score = tie ? 0.5 : res.order[0] === aSeat ? 1 : 0;
    parentPort?.postMessage({ seed, aSeat, score, margin: (res.points[aSeat] as number) - (res.points[1 - aSeat] as number), ms, n, max, faults });
  }
} else {
  const args = new Map<string, string>();
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) args.set((argv[i] as string).replace(/^--/, ''), argv[i + 1] as string);
  const a = args.get('a') ?? 'trio';
  const pairs = Number(args.get('pairs') ?? 10);
  const seed0 = Number(args.get('seed0') ?? 1);
  const opening = args.get('opening') ?? 'book';
  const workers = Number(args.get('workers') ?? 2);
  const jobs: [number, number][] = [];
  for (let s = 0; s < pairs; s += 1) jobs.push([seed0 + s, 0], [seed0 + s, 1]);
  const t0 = Date.now();
  const role = [{ s: 0, n: 0 }, { s: 0, n: 0 }];
  let ms = 0, n = 0, max = 0, faults = 0, margin = 0;
  await Promise.all(Array.from({ length: workers }, (_, k) => new Promise<void>((res) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { a, jobs: jobs.filter((_, i) => i % workers === k), opening } });
    w.on('message', (m: { aSeat: number; score: number; margin: number; ms: number; n: number; max: number; faults: number }) => {
      const r = role[m.aSeat] as { s: number; n: number }; r.s += m.score; r.n += 1; ms += m.ms; n += m.n; max = Math.max(max, m.max); faults += m.faults; margin += m.margin;
    });
    w.on('error', (e) => { console.error(e); res(); });
    w.on('exit', () => res());
  })));
  const tot = (role[0] as { s: number }).s + (role[1] as { s: number }).s;
  const games = (role[0] as { n: number }).n + (role[1] as { n: number }).n;
  console.log(`${a} vs expert, ${String(games)} duels (${opening}), ${String(Math.round((Date.now() - t0) / 1000))}s: score ${(100 * tot / games).toFixed(1)}%  as leader ${(100 * (role[0] as { s: number }).s / (role[0] as { n: number }).n).toFixed(1)}%  as follower ${(100 * (role[1] as { s: number }).s / (role[1] as { n: number }).n).toFixed(1)}%  margin ${(margin / games).toFixed(2)}  ms ${(ms / n).toFixed(1)} max ${max.toFixed(0)} faults ${String(faults)}`);
}
