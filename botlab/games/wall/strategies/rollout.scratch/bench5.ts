import { duelBoard, play, SETUP, type Board } from '../../core.ts';
import { placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import { fromBoard, genTurns, MAXT, voronoi, doMove, undoMove, liveAfterVoronoi, gapsOf, vOwner, apply, copyPos, newPos, rootInfo, EXPERT_W } from '../rollout.fast.ts';
const b = duelBoard(0); const rr = seeded(3);
while (b.phase === SETUP) { const pool = placements(b, b.turn).slice(0, 8); play(b, { place: pool[Math.floor(rr() * pool.length)]!.cell, kind: 0 }); }
const pos = fromBoard(b);
const buf = new Int32Array(MAXT); const n = genTurns(pos, 0, buf);
const sim = newPos();
let i = 0;
for (const [name, f] of [
  ['voronoi', () => voronoi(pos)],
  ['do/undo', () => { const t = buf[(i++) % n]!; doMove(pos, t); undoMove(pos, t); }],
  ['live', () => liveAfterVoronoi(pos)],
  ['gaps', () => gapsOf(pos, 0)],
  ['vOwner', () => vOwner(24)],
  ['genTurns', () => genTurns(pos, 0, buf)],
  ['rootInfo', () => rootInfo(pos, 0, EXPERT_W)],
  ['copy+apply', () => { copyPos(sim, pos); apply(sim, buf[(i++) % n]!); }],
  ['copy', () => { copyPos(sim, pos); }],
] as [string, () => void][]) {
  for (let j = 0; j < 200000; j++) f();
  const t = performance.now(); const N = 2000000;
  for (let j = 0; j < N; j++) f();
  console.log(name.padEnd(10), ((performance.now() - t) / N * 1e6).toFixed(0), 'ns');
}
