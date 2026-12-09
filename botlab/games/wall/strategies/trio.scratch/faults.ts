import { DONE, SETUP, duelBoard, legalTurns, play, setupKinds, trioBoard, render, type Board, type Turn } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import make from '../trio.ts';
const key = (t: Turn): string => t.place !== undefined ? `P${String(t.place)}k${String(t.kind ?? -1)}` : `M${String(t.from)}>${String(t.to)}b${String(t.brk ?? -1)}w${String(t.wall)}`;
for (let seed = 1; seed <= 3; seed += 1) {
  const r = seeded(seed);
  const s = make({});
  const memo = {};
  for (const b of [trioBoard(), duelBoard(0)]) {
    while (b.phase !== DONE) {
      let t: Turn;
      if (b.phase === SETUP) { const kinds = setupKinds(b); const pool = placements(b, b.turn).slice(0, 8); t = { kind: kinds[0] as number, place: (pool[Math.floor(r() * pool.length)] as { cell: number }).cell }; }
      else if (b.turn === 0) {
        t = s.decide(b, { seat: 0, budgetMs: 100, random: r, memo }) as Turn;
        const legal = legalTurns(b).map(key);
        if (!legal.includes(key(t))) { console.log('ILLEGAL', b.seats, JSON.stringify(t), b.breaker); console.log(render(b)); process.exit(1); }
      } else t = expertTurn(b);
      play(b, t);
    }
  }
}
console.log('no faults');
