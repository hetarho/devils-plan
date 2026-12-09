import { duelBoard, trioBoard, legalTurns, play, MOVE, SETUP, setupKinds, type Board } from '../../core.ts';
import { prospects } from '../../expert.ts';
import { fromBoard, turnOf } from '../rollout.fast.ts';
import { turnValue, rootInfo, ROOT, EXPERT_W } from '../rollout.fast.ts';
import { seeded } from '../../../../kit/types.ts';
const r = seeded(21);
let checked = 0, bad = 0;
for (let g = 0; g < 600; g += 1) {
  const b: Board = g % 2 ? duelBoard(0) : trioBoard();
  while (b.phase === SETUP) {
    const kinds = setupKinds(b);
    let c; do { c = Math.floor(r() * 49); } while (b.occupied[c]);
    play(b, { place: c, kind: kinds[Math.floor(r() * kinds.length)]! });
  }
  while (b.phase === MOVE) {
    const pos = fromBoard(b);
    rootInfo(pos, b.turn, EXPERT_W);
    for (const p of prospects(b, b.turn, true)) {
      const v = turnValue(pos, turnOf(p.turn), b.turn, ROOT.held, ROOT.price, EXPERT_W);
      checked++;
      if (Math.abs(v - p.value) > 1e-9) { bad++; if (bad < 5) console.log('diff', g, JSON.stringify(p.turn), p.value, v, p.live); }
    }
    const ts = legalTurns(b);
    play(b, ts[Math.floor(r() * ts.length)]!);
  }
}
console.log('checked', checked, 'bad', bad);
