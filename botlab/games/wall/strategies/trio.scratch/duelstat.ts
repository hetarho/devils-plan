// Leader vs follower win rate of expert-vs-expert duels (book or own openings). node duelstat.ts N seed0 opening
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { DONE, SETUP, duelBoard, play, setupKinds, type Board, type Turn } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { seeded, type Random } from '../../../../kit/types.ts';

function book(board: Board, random: Random): Turn {
  const kinds = setupKinds(board);
  const pool = placements(board, board.turn).slice(0, 8);
  return { kind: kinds[Math.floor(random() * kinds.length)] as number, place: (pool[Math.floor(random() * pool.length)] as { cell: number }).cell };
}
if (!isMainThread) {
  const { seeds, opening } = workerData as { seeds: number[]; opening: string };
  for (const seed of seeds) {
    const b = duelBoard(0);
    const r = seeded(seed * 7919 + 13);
    const rr = [seeded(seed * 31 + 1), seeded(seed * 31 + 978)];
    while (b.phase !== DONE) {
      const t = b.phase === SETUP && opening === 'book' ? book(b, r) : expertTurn(b, rr[b.turn] as Random);
      play(b, t);
    }
    const res = b.result as NonNullable<Board['result']>;
    parentPort?.postMessage({ seed, winner: res.order[0], points: res.points, tie: res.points[0] === res.points[1] && res.biggest[0] === res.biggest[1] });
  }
} else {
  const n = Number(process.argv[2] ?? 100);
  const s0 = Number(process.argv[3] ?? 1);
  const opening = process.argv[4] ?? 'book';
  const all = Array.from({ length: n }, (_, i) => s0 + i);
  let lead = 0, ties = 0, done = 0, margin = 0;
  await Promise.all([0, 1].map((k) => new Promise<void>((res) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { seeds: all.filter((_, i) => i % 2 === k), opening } });
    w.on('message', (m: { winner: number; points: number[]; tie: boolean }) => { done += 1; if (m.winner === 0) lead += 1; if (m.tie) ties += 1; margin += (m.points[0] as number) - (m.points[1] as number); });
    w.on('exit', () => res());
  })));
  console.log(`duels ${String(done)} opening ${opening}: leader wins ${String(lead)} (${(100 * lead / done).toFixed(1)}%), ties ${String(ties)}, mean leader margin ${(margin / done).toFixed(2)}`);
}
