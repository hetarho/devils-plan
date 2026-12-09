import { duelBoard, trioBoard, play, MOVE, SETUP, setupKinds, type Board } from '../../core.ts';
import { placements } from '../../expert.ts';
import { fromBoard, toTurn } from '../rollout.fast.ts';
import { expertMove } from '../rollout.expert.ts';
import { seeded } from '../../../../kit/types.ts';
const r = seeded(8);
for (const seats of [2, 3]) {
  let ms = 0, n = 0, max = 0;
  for (let g = 0; g < 10; g++) {
    const b: Board = seats === 2 ? duelBoard(0) : trioBoard();
    while (b.phase === SETUP) { const k = setupKinds(b); const pool = placements(b, b.turn).slice(0, 6); play(b, { place: pool[Math.floor(r() * pool.length)]!.cell, kind: k[Math.floor(r() * k.length)]! }); }
    while (b.phase === MOVE) { const t = performance.now(); const m = expertMove(fromBoard(b)); const d = performance.now() - t; ms += d; n++; if (d > max) max = d; play(b, toTurn(m)); }
  }
  console.log(seats, 'seats: fast expert', (ms / n).toFixed(2), 'ms mean,', max.toFixed(1), 'max over', n, 'turns');
}
