import { duelBoard, play, SETUP, type Board } from '../../core.ts';
import { placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import { fromBoard, genTurns, MAXT } from '../rollout.fast.ts';
import { playout, type Policy } from '../rollout.play.ts';
import { turnValue, EXPERT_W } from '../rollout.fast.ts';
const r = seeded(5);
function opening(leader: number, rr: () => number): Board {
  const b = duelBoard(leader);
  while (b.phase === SETUP) { const pool = placements(b, b.turn).slice(0, 8); play(b, { place: pool[Math.floor(rr() * pool.length)]!.cell, kind: 0 }); }
  return b;
}
const openings = Array.from({ length: 40 }, (_, i) => fromBoard(opening(0, seeded(100 + i))));
const buf = new Int32Array(MAXT);
const pos = openings[0]!;
const n = genTurns(pos, 0, buf);
for (let i = 0; i < 200000; i++) turnValue(pos, buf[i % n]!, 0, 0, 2.5, EXPERT_W);
let t = performance.now();
for (let i = 0; i < 2000000; i++) turnValue(pos, buf[i % n]!, 0, 0, 2.5, EXPERT_W);
console.log('turnValue', ((performance.now() - t) / 2000000 * 1e6).toFixed(0), 'ns');
const mk = (k: number, temp: number, eps = 0, depth = 0): Policy => ({ k, eps, temp, cut: true, depth, w: EXPERT_W });
for (const [name, pol] of [['g', mk(0, 0)], ['t0.5', mk(0, 0.5)], ['t1', mk(0, 1)], ['t2', mk(0, 2)], ['k8t0', mk(8, 0)], ['k4t0', mk(4, 0)], ['e.1', mk(0, 0, 0.1)], ['d8t1', mk(0, 1, 0, 8)]] as [string, Policy][]) {
  let cnt = 0, plies = 0;
  t = performance.now();
  while (performance.now() - t < 1500) for (const o of openings) { plies += playout(o, pol, r, 0).plies; cnt++; }
  const ms = performance.now() - t;
  console.log(name.padEnd(6), 'playouts/s', Math.round(cnt / ms * 1000), 'plies', (plies / cnt).toFixed(1), 'us/ply', (ms * 1000 / plies).toFixed(1));
}
