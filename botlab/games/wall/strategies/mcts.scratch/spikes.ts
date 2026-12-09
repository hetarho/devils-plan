// Local self-play recording slow decisions. Usage: node spikes.ts <games>
import { DONE, SETUP, duelBoard, play, setupKinds, type Board } from '../../core.ts';
import { placements } from '../../expert.ts';
import { DEFAULTS, decideMove, type Stats } from '../mcts.ts';
const games = Number(process.argv[2] ?? 6);
let seed = 17;
const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
let n = 0, total = 0, max = 0;
for (let g = 0; g < games; g += 1) {
  const b: Board = duelBoard(g % 2);
  while (b.phase === SETUP) { const pool = placements(b, b.turn).slice(0, 8); play(b, { place: pool[Math.floor(rnd() * pool.length)]!.cell, kind: setupKinds(b)[0] }); }
  const memos = [{}, {}];
  while (b.phase !== DONE) {
    const st: Stats = { iters: 0 };
    const t0 = performance.now();
    const t = decideMove(b, b.turn, { ...DEFAULTS }, memos[b.turn] as never, st);
    const ms = performance.now() - t0;
    n += 1; total += ms; max = Math.max(max, ms);
    if (ms > 120) console.log(`slow ${ms.toFixed(0)}ms setup=${st.setupMs?.toFixed(1)} it=${st.iters} nodes=${st.nodes} entries=${st.entries} reused=${st.reused}`);
    play(b, t);
  }
}
console.log(`decisions ${n} mean ${(total / n).toFixed(1)} max ${max.toFixed(0)}`);
