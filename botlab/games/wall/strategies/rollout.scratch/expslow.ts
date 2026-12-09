import { trioBoard, play, MOVE, SETUP, setupKinds, legalTurns, type Board } from '../../core.ts';
import { placements } from '../../expert.ts';
import { fromBoard, toTurn, genTurns, MAXT } from '../rollout.fast.ts';
import { expertMove } from '../rollout.expert.ts';
import { seeded } from '../../../../kit/types.ts';
const r = seeded(18);
const times: [number, number, number][] = [];
const buf = new Int32Array(MAXT);
for (let g = 0; g < 30; g++) {
  const b: Board = trioBoard();
  while (b.phase === SETUP) { const k = setupKinds(b); const pool = placements(b, b.turn).slice(0, 6); play(b, { place: pool[Math.floor(r() * pool.length)]!.cell, kind: k[Math.floor(r() * k.length)]! }); }
  while (b.phase === MOVE) {
    const pos = fromBoard(b);
    const t = performance.now(); const m = expertMove(pos); const d = performance.now() - t;
    times.push([d, genTurns(pos, pos.turn, buf), b.built]);
    if (r() < 0.2) { const ts = legalTurns(b); play(b, ts[Math.floor(r() * ts.length)]!); } else play(b, toTurn(m));
  }
}
times.sort((a, b) => b[0] - a[0]);
console.log('n', times.length, 'top:', times.slice(0, 8).map(([d, n, w]) => `${d.toFixed(1)}ms/${n}turns/${w}walls`).join(' '));
console.log('p50', times[Math.floor(times.length / 2)]![0].toFixed(2), 'p90', times[Math.floor(times.length / 10)]![0].toFixed(2));
