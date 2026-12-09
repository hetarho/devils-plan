import { duelBoard, trioBoard, legalTurns, play, MOVE, SETUP, DONE, setupKinds, type Board } from '../../core.ts';
import { fromBoard, genTurns, apply, turnOf, newPos, MAXT } from '../rollout.fast.ts';
import { seeded } from '../../../../kit/types.ts';
const r = seeded(11);
const buf = new Int32Array(MAXT);
let checked = 0, games = 0;
for (let g = 0; g < 4000; g += 1) {
  const b: Board = g % 2 ? duelBoard(g % 4 === 1 ? 0 : 1) : trioBoard();
  while (b.phase === SETUP) {
    const kinds = setupKinds(b);
    let c; do { c = Math.floor(r() * 49); } while (b.occupied[c]);
    play(b, { place: c, kind: kinds[Math.floor(r() * kinds.length)]! });
  }
  const pos = fromBoard(b);
  while (b.phase === MOVE) {
    if (pos.turn !== b.turn || pos.phase !== MOVE) throw new Error('turn mismatch');
    const ts = legalTurns(b);
    const n = genTurns(pos, pos.turn, buf);
    const a = ts.map(turnOf).sort((x, y) => x - y).join(',');
    const f = Array.from(buf.subarray(0, n)).sort((x, y) => x - y).join(',');
    if (a !== f) throw new Error(`turns differ g${g}\n${a}\n${f}`);
    const t = ts[Math.floor(r() * ts.length)]!;
    play(b, t); apply(pos, turnOf(t)); checked++;
  }
  if (pos.phase !== DONE) throw new Error('end mismatch');
  const res = b.result!;
  if (res.order.join() !== Array.from(pos.order.subarray(0, b.seats)).join() || res.points.join() !== Array.from(pos.points.subarray(0, b.seats)).join())
    throw new Error(`result differs g${g} ${JSON.stringify(res)} ${pos.order} ${pos.points}`);
  games++;
}
console.log('ok', games, 'games', checked, 'turns');
