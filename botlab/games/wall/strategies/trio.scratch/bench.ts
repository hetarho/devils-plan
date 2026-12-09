import { DONE, SETUP, play, setupKinds, trioBoard, type Turn } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import { toPos, terr, infl, gapsOf, outlookFast, genTurns } from '../trio.fast.ts';
const r = seeded(77);
const b = trioBoard();
let moves = 0;
while (b.phase !== DONE && moves < 12) {
  let turn: Turn;
  if (b.phase === SETUP) { const kinds = setupKinds(b); const pool = placements(b, b.turn).slice(0, 8); turn = { kind: kinds[0] as number, place: (pool[Math.floor(r() * pool.length)] as { cell: number }).cell }; }
  else { turn = expertTurn(b); moves += 1; }
  play(b, turn);
}
const p = toPos(b);
const N = 200000;
let t = performance.now(); let x = 0;
for (let i = 0; i < N; i += 1) x += terr(p) ? 1 : 0;
console.log('terr', ((performance.now() - t) * 1000 / N).toFixed(3), 'us');
t = performance.now();
for (let i = 0; i < N; i += 1) infl(p);
console.log('infl', ((performance.now() - t) * 1000 / N).toFixed(3), 'us');
t = performance.now();
for (let i = 0; i < N; i += 1) x += gapsOf(p, i % 3);
console.log('gaps', ((performance.now() - t) * 1000 / N).toFixed(3), 'us');
t = performance.now();
for (let i = 0; i < N; i += 1) x += outlookFast(p, i % 3, 10, false);
console.log('outlook', ((performance.now() - t) * 1000 / N).toFixed(3), 'us');
const buf = new Int16Array(1600);
t = performance.now();
for (let i = 0; i < N; i += 1) x += genTurns(p, i % 3, buf);
console.log('gen', ((performance.now() - t) * 1000 / N).toFixed(3), 'us', genTurns(p, 0, buf));
console.log(x);
