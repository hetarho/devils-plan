// One local game mcts vs core expert, printing per-move search stats.
import { DONE, SETUP, duelBoard, play, setupKinds, type Board } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { DEFAULTS, decideMove } from '../mcts.ts';
const seedArg = Number(process.argv[2] ?? 1);
let seed = seedArg;
const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const b: Board = duelBoard(0);
while (b.phase === SETUP) { const pool = placements(b, b.turn).slice(0, 8); play(b, { place: pool[Math.floor(rnd() * pool.length)]!.cell, kind: setupKinds(b)[0] }); }
const memo: Record<string, unknown> = {};
const lines: string[] = [];
while (b.phase !== DONE) {
  if (b.turn === 0) {
    const st = { iters: 0, reused: 0, rootN: 0, best: 0, value: 0, depth: 0, setupMs: 0, nodes: 0, entries: 0 };
    const t0 = performance.now();
    const t = decideMove(b, 0, { ...DEFAULTS }, memo as never, st as never);
    const ms = performance.now() - t0;
    lines.push(`ms=${ms.toFixed(1)} setup=${st.setupMs.toFixed(2)} it=${st.iters} reusedN=${st.reused} nodes=${st.nodes} entries=${st.entries} v=${st.value.toFixed(2)} d=${st.depth}`);
    play(b, t);
  } else play(b, expertTurn(b));
}
console.log(lines.join('\n'));
console.log('result', b.result!.points);
