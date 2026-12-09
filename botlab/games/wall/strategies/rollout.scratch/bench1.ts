// Speed of playouts and strength of policies against each other (fast engine), from book-like duel openings.
import { duelBoard, play, SETUP, DONE, type Board } from '../../core.ts';
import { placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import { fromBoard, newPos, copyPos, apply } from '../rollout.fast.ts';
import { playout, policyTurn, type Policy } from '../rollout.play.ts';
const r = seeded(5);
function opening(leader: number, rr: () => number): Board {
  const b = duelBoard(leader);
  while (b.phase === SETUP) {
    const pool = placements(b, b.turn).slice(0, 8);
    play(b, { place: pool[Math.floor(rr() * pool.length)]!.cell, kind: 0 });
  }
  return b;
}
const openings = Array.from({ length: 40 }, (_, i) => fromBoard(opening(0, seeded(100 + i))));
const pols: Record<string, Policy> = {
  random: { k: 0, eps: 1, cut: true, depth: 0 },
  k2: { k: 2, eps: 0, cut: true, depth: 0 },
  k4: { k: 4, eps: 0, cut: true, depth: 0 },
  k8: { k: 8, eps: 0, cut: true, depth: 0 },
  all: { k: 0, eps: 0, cut: true, depth: 0 },
  alle1: { k: 0, eps: 0.1, cut: true, depth: 0 },
  alle2: { k: 0, eps: 0.2, cut: true, depth: 0 },
  k4e1: { k: 4, eps: 0.1, cut: true, depth: 0 },
};
for (const [name, pol] of Object.entries(pols)) {
  let n = 0, plies = 0;
  const t = performance.now();
  while (performance.now() - t < 1000) { for (const o of openings) { plies += playout(o, pol, r).plies; n++; } }
  const ms = performance.now() - t;
  const nc = { ...pol, cut: false };
  let n2 = 0, plies2 = 0; const t2 = performance.now();
  while (performance.now() - t2 < 500) { for (const o of openings) { plies2 += playout(o, nc, r).plies; n2++; } }
  const ms2 = performance.now() - t2;
  console.log(name.padEnd(7), 'playouts/s', Math.round(n / ms * 1000), 'plies', (plies / n).toFixed(1), '| no cut: playouts/s', Math.round(n2 / ms2 * 1000), 'plies', (plies2 / n2).toFixed(1));
}
// head to head: A plays seat 0 and seat 1 in each opening, many noise seeds
const sim = newPos();
function match(a: Policy, b: Policy, games: number): number {
  let score = 0, total = 0;
  for (let g = 0; g < games; g++) {
    const o = openings[g % openings.length]!;
    for (const aSeat of [0, 1]) {
      copyPos(sim, o);
      while (sim.phase !== DONE) { const pol = sim.turn === aSeat ? a : b; apply(sim, policyTurn(sim, pol, r)); }
      const pa = sim.points[aSeat]!, pb = sim.points[1 - aSeat]!;
      score += pa > pb ? 1 : pa < pb ? 0 : (sim.biggest[aSeat]! > sim.biggest[1 - aSeat]! ? 1 : sim.biggest[aSeat]! < sim.biggest[1 - aSeat]! ? 0 : 0.5);
      total++;
    }
  }
  return score / total;
}
const pairs: [string, string][] = [['k2', 'random'], ['k4', 'k2'], ['k8', 'k4'], ['all', 'k8'], ['alle1', 'all'], ['alle2', 'all'], ['k4e1', 'k4']];
for (const [a, b] of pairs) console.log(a, 'vs', b, (match(pols[a]!, pols[b]!, 400) * 100).toFixed(1) + '%');
