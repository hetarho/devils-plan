import { duelBoard, legalTurns, play, clone, MOVE, DONE, SETUP, type Board } from '../../core.ts';
import { placements, expertTurn } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
const r = seeded(7);
function opening(): Board {
  const b = duelBoard(0);
  while (b.phase === SETUP) {
    const pool = placements(b, b.turn).slice(0, 8);
    play(b, { place: pool[Math.floor(r() * pool.length)]!.cell, kind: 0 });
  }
  return b;
}
let turns = 0, games = 0;
let t = performance.now();
let lens: number[] = [];
for (let g = 0; g < 2000; g += 1) {
  const b = opening();
  let n = 0;
  while (b.phase === MOVE) { const ts = legalTurns(b); play(b, ts[Math.floor(r() * ts.length)]!); n++; }
  turns += n; games++; lens.push(n);
}
let ms = performance.now() - t;
console.log('random core playouts', (ms / games).toFixed(3), 'ms/game', (turns / games).toFixed(1), 'turns/game');
t = performance.now(); let et = 0; let el: number[] = [];
for (let g = 0; g < 10; g += 1) {
  const b = opening(); let n = 0;
  while (b.phase === MOVE) { play(b, expertTurn(b, r)); n++; }
  et += n; el.push(n);
}
ms = performance.now() - t;
console.log('expert self-play', (ms / et).toFixed(2), 'ms/turn', (et / 10).toFixed(1), 'turns/game', el.join(','));
