import { duelBoard, play, SETUP, type Board } from '../../core.ts';
import { placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import { fromBoard, voronoi, regionsOf, genTurns, doMove, undoMove, MAXT } from '../rollout.fast.ts';
const b = duelBoard(0);
const rr = seeded(3);
while (b.phase === SETUP) { const pool = placements(b, b.turn).slice(0, 8); play(b, { place: pool[Math.floor(rr() * pool.length)]!.cell, kind: 0 }); }
const pos = fromBoard(b);
const buf = new Int32Array(MAXT);
for (const [name, f] of [
  ['voronoi', () => voronoi(pos)],
  ['regions', () => regionsOf(pos)],
  ['genTurns', () => genTurns(pos, 0, buf)],
  ['do/undo', () => { doMove(pos, buf[5]!); undoMove(pos, buf[5]!); }],
] as [string, () => void][]) {
  genTurns(pos, 0, buf);
  for (let i = 0; i < 100000; i++) f();
  const t = performance.now(); const N = 2000000;
  for (let i = 0; i < N; i++) f();
  console.log(name, ((performance.now() - t) / N * 1e6).toFixed(0), 'ns');
}
