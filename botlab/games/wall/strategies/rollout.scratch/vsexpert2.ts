// The expert's one-turn reading (greedy template) vs the expert, and variants of the weights.
import { duelBoard, play, SETUP, MOVE } from '../../core.ts';
import { placements, expertTurn, prospects, EXPERT, search } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
const games = Number(process.argv[2] ?? 40);
const mode = process.argv[3] ?? 'greedy';
const r = seeded(9);
let score = 0, n = 0, margin = 0;
for (let g = 0; g < games; g++) {
  for (const me of [0, 1]) {
    const rr = seeded(1000 + g);
    const b = duelBoard(0);
    while (b.phase === SETUP) { const pool = placements(b, b.turn).slice(0, 8); play(b, { place: pool[Math.floor(rr() * pool.length)]!.cell, kind: 0 }); }
    while (b.phase === MOVE) {
      if (b.turn === me) {
        if (mode === 'greedy') play(b, prospects(b, me, true)[0]!.turn);
        else if (mode === 'nogap') play(b, prospects(b, me, true, { ...EXPERT, openBorder: 0 })[0]!.turn);
        else if (mode === 'two') { const s = search(b, me, [8, 5]); let best = s[0]!; for (const x of s) if (x.value > best.value) best = x; play(b, best.turn); }
      }
      else play(b, expertTurn(b, r));
    }
    const res = b.result!;
    const d = res.points[me]! - res.points[1 - me]!;
    margin += d;
    score += res.order[0] === me ? (d === 0 && res.biggest[0] === res.biggest[1] ? 0.5 : 1) : 0;
    n++;
  }
}
console.log(`${mode}: ${(score / n * 100).toFixed(1)}% over ${n}, mean margin ${(margin / n).toFixed(1)}`);
