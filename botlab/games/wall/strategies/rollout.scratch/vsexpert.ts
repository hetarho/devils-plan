// Policy (fast engine, one turn per move) vs the core expert, from book-like duel openings, both sides.
import { duelBoard, play, SETUP, MOVE, type Board } from '../../core.ts';
import { placements, expertTurn } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import { fromBoard, toTurn } from '../rollout.fast.ts';
import { policyTurn, type Policy } from '../rollout.play.ts';
const [k, eps, games] = process.argv.slice(2).map(Number);
const pol: Policy = { k: k!, eps: eps!, cut: false, depth: 0 };
const r = seeded(9);
let score = 0, n = 0, margin = 0;
for (let g = 0; g < games!; g++) {
  for (const me of [0, 1]) {
    const rr = seeded(1000 + g);
    const b = duelBoard(0);
    while (b.phase === SETUP) { const pool = placements(b, b.turn).slice(0, 8); play(b, { place: pool[Math.floor(rr() * pool.length)]!.cell, kind: 0 }); }
    while (b.phase === MOVE) {
      if (b.turn === me) play(b, toTurn(policyTurn(fromBoard(b), pol, r)));
      else play(b, expertTurn(b, r));
    }
    const res = b.result!;
    const d = res.points[me]! - res.points[1 - me]!;
    margin += d;
    score += res.order[0] === me ? (d === 0 && res.biggest[0] === res.biggest[1] ? 0.5 : 1) : 0;
    n++;
  }
}
console.log(`k=${k} eps=${eps}: ${(score / n * 100).toFixed(1)}% over ${n}, mean margin ${(margin / n).toFixed(1)}`);
