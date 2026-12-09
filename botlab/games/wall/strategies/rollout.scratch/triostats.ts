// Trio first boards: rollout (seat rotated) vs two fast experts; prints first-place rate and playout stats.
import { trioBoard, play, SETUP, MOVE, setupKinds } from '../../core.ts';
import { placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import { fromBoard, toTurn } from '../rollout.fast.ts';
import { expertMove } from '../rollout.expert.ts';
import rollout, { STATS } from '../rollout.ts';
const params = Object.fromEntries(new URLSearchParams(process.argv[2] ?? ''));
const games = Number(process.argv[3] ?? 2);
const strat = rollout(params);
let first = 0, n = 0, maxMs = 0, totMs = 0, dec = 0;
for (let g = 0; g < games; g++) {
  for (const me of [0, 1, 2]) {
    const rr = seeded(900 + g);
    const b = trioBoard();
    while (b.phase === SETUP) { const k = setupKinds(b); const pool = placements(b, b.turn).slice(0, 8); play(b, { place: pool[Math.floor(rr() * pool.length)]!.cell, kind: k[Math.floor(rr() * k.length)]! }); }
    const random = seeded(77 + g);
    while (b.phase === MOVE) {
      if (b.turn === me) { const t = performance.now(); play(b, strat.decide(b, { seat: me, budgetMs: 100, random, memo: {} }) as never); const d = performance.now() - t; totMs += d; dec++; if (d > maxMs) maxMs = d; }
      else play(b, toTurn(expertMove(fromBoard(b))));
    }
    if (b.result!.order[0] === me) first++;
    n++;
  }
}
console.log(process.argv[2], `first ${(first / n * 100).toFixed(0)}% (${n} boards)`, 'playouts/decision', (STATS.playouts / STATS.decisions).toFixed(0), 'plies/playout', (STATS.plies / STATS.playouts).toFixed(1), 'mean ms', (totMs / dec).toFixed(1), 'max', maxMs.toFixed(0));
