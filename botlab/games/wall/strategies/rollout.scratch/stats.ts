// Plays a few duel games of a rollout config vs the fast expert in-process and prints playout statistics.
import { duelBoard, play, SETUP, MOVE } from '../../core.ts';
import { placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import { fromBoard, toTurn } from '../rollout.fast.ts';
import { expertMove } from '../rollout.expert.ts';
import rollout, { STATS } from '../rollout.ts';
const params = Object.fromEntries(new URLSearchParams(process.argv[2] ?? ''));
const games = Number(process.argv[3] ?? 4);
const strat = rollout(params);
let score = 0, n = 0; const hm = [0, 0];
for (let g = 0; g < games; g++) {
  for (const me of [0, 1]) {
    const rr = seeded(500 + g);
    const b = duelBoard(0);
    while (b.phase === SETUP) { const pool = placements(b, b.turn).slice(0, 8); play(b, { place: pool[Math.floor(rr() * pool.length)]!.cell, kind: 0 }); }
    const random = seeded(77 + g);
    const memo: Record<string, unknown> = {};
    while (b.phase === MOVE) {
      if (b.turn === me) play(b, strat.decide(b, { seat: me, budgetMs: 100, random, memo }) as never);
      else play(b, toTurn(expertMove(fromBoard(b))));
    }
    const nt = memo.rollout as { hits: number; misses: number };
    hm[0] += nt.hits; hm[1] += nt.misses;
    const res = b.result!;
    score += res.order[0] === me ? (res.points[0] === res.points[1] && res.biggest[0] === res.biggest[1] ? 0.5 : 1) : 0;
    n++;
  }
}
console.log(process.argv[2], `score ${(score / n * 100).toFixed(0)}% (${n} games)`, 'playouts/decision', (STATS.playouts / STATS.decisions).toFixed(0), 'plies/playout', (STATS.plies / STATS.playouts).toFixed(1), 'candidates', (STATS.candidates / STATS.decisions).toFixed(1), 'hits/misses', hm.join('/'));
