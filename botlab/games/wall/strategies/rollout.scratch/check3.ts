import { duelBoard, trioBoard, legalTurns, play, MOVE, SETUP, setupKinds, type Board } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { fromBoard, turnOf } from '../rollout.fast.ts';
import { expertMove } from '../rollout.expert.ts';
import { seeded } from '../../../../kit/types.ts';
const r = seeded(31);
let checked = 0, bad = 0, coreMs = 0, fastMs = 0;
const games = Number(process.argv[2] ?? 40);
for (let g = 0; g < games; g += 1) {
  const b: Board = g % 2 ? duelBoard(g % 4 === 1 ? 0 : 1) : trioBoard();
  while (b.phase === SETUP) {
    const kinds = setupKinds(b);
    const pool = placements(b, b.turn).slice(0, 6);
    play(b, { place: pool[Math.floor(r() * pool.length)]!.cell, kind: kinds[Math.floor(r() * kinds.length)]! });
  }
  while (b.phase === MOVE) {
    let t = performance.now();
    const a = expertTurn(b, r);
    coreMs += performance.now() - t;
    t = performance.now();
    const f = expertMove(fromBoard(b));
    fastMs += performance.now() - t;
    checked++;
    if (turnOf(a) !== f) { bad++; if (bad < 5) console.log('diff', g, b.seats, JSON.stringify(a), f); }
    // mix expert and random turns to visit varied positions
    if (r() < 0.3) { const ts = legalTurns(b); play(b, ts[Math.floor(r() * ts.length)]!); } else play(b, a);
  }
}
console.log('checked', checked, 'bad', bad, 'core ms/turn', (coreMs / checked).toFixed(2), 'fast ms/turn', (fastMs / checked).toFixed(2));
