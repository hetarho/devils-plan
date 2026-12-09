// Adaptive rollout vs a non-expert opponent (greedy one-turn policy with noise): the reply model must switch off.
import { duelBoard, play, SETUP, MOVE } from '../../core.ts';
import { placements, prospects } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import rollout from '../rollout.ts';
const strat = rollout({ temp: '0.5', k: '12' });
for (let g = 0; g < 2; g++) {
  const rr = seeded(40 + g); const b = duelBoard(0);
  while (b.phase === SETUP) { const pool = placements(b, b.turn).slice(0, 8); play(b, { place: pool[Math.floor(rr() * pool.length)]!.cell, kind: 0 }); }
  const memo: Record<string, unknown> = {}; const random = seeded(3 + g);
  while (b.phase === MOVE) {
    if (b.turn === 0) play(b, strat.decide(b, { seat: 0, budgetMs: 100, random, memo }) as never);
    else { const p = prospects(b, 1, true); play(b, p[Math.min(p.length - 1, Math.floor(rr() * 2))]!.turn); }
  }
  console.log('game', g, JSON.stringify({ hits: (memo.rollout as { hits: number }).hits, misses: (memo.rollout as { misses: number }).misses }), 'winner', b.result!.order[0]);
}
