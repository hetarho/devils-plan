// Playouts per second from positions sampled out of expert games (duel and trio), per policy.
import { duelBoard, trioBoard, play, MOVE, SETUP, setupKinds, type Board } from '../../core.ts';
import { placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import { fromBoard, toTurn, EXPERT_W, type Pos } from '../rollout.fast.ts';
import { expertMove } from '../rollout.expert.ts';
import { playout, type Policy } from '../rollout.play.ts';
const r = seeded(2);
for (const seats of [2, 3]) {
  const positions: Pos[] = [];
  for (let g = 0; g < 12; g++) {
    const b: Board = seats === 2 ? duelBoard(0) : trioBoard();
    while (b.phase === SETUP) { const k = setupKinds(b); const pool = placements(b, b.turn).slice(0, 8); play(b, { place: pool[Math.floor(r() * pool.length)]!.cell, kind: k[Math.floor(r() * k.length)]! }); }
    while (b.phase === MOVE) { if (b.built % 4 === 0) positions.push(fromBoard(b)); play(b, toTurn(expertMove(fromBoard(b)))); }
  }
  const mk = (k: number, temp: number, eps = 0): Policy => ({ k, eps, temp, cut: true, depth: 0, w: EXPERT_W });
  for (const [name, pol] of [['random', mk(0, 0, 1)], ['greedy all, temp 0.5', mk(0, 0.5)], ['greedy all, temp 1', mk(0, 1)], ['sampled k=12, temp 0.5', mk(12, 0.5)], ['sampled k=4', mk(4, 0.5)]] as [string, Policy][]) {
    let n = 0, plies = 0; const t = performance.now();
    while (performance.now() - t < 1500) for (const p of positions) { plies += playout(p, pol, r, p.turn).plies; n++; }
    const s = (performance.now() - t) / 1000;
    console.log(`${seats} seats, ${name}: ${Math.round(n / s)} playouts/s, ${Math.round(plies / s)} plies/s, ${(plies / n).toFixed(1)} plies/playout (${positions.length} positions)`);
  }
}
