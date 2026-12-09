// Plays expert-vs-expert duels (book-like openings) and runs deep's think() on every move position: depth, nodes, ms.
import { DONE, SETUP, duelBoard, play, legalTurns, type Board } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import deep, { internals, last, think } from '../deep.ts';

const ms = Number(process.argv[2] ?? 85);
const gamesN = Number(process.argv[3] ?? 4);
const byPhase = new Map<number, { n: number; depth: number; nodes: number; ms: number; max: number }>();
void deep;
internals.setParams(Object.fromEntries([...new URLSearchParams(process.argv[4] ?? '')].map(([k, v]) => [k, Number(v)])));
for (let g = 0; g < gamesN; g += 1) {
  const random = seeded(g * 11 + 5);
  const board: Board = duelBoard(0);
  while (board.phase !== DONE) {
    if (board.phase === SETUP) {
      const pool = placements(board, board.turn).slice(0, 8);
      play(board, { place: pool[Math.floor(random() * pool.length)]!.cell, kind: 0 });
      continue;
    }
    const phase = Math.min(4, Math.floor(board.built / 8));
    const t0 = performance.now();
    think(board, board.turn, ms);
    const took = performance.now() - t0;
    const e = byPhase.get(phase) ?? { n: 0, depth: 0, nodes: 0, ms: 0, max: 0 };
    e.n += 1; e.depth += last.depth; e.nodes += last.nodes; e.ms += took; e.max = Math.max(e.max, took);
    byPhase.set(phase, e);
    play(board, expertTurn(board, random));
    void legalTurns;
  }
}
for (const [phase, e] of [...byPhase].sort((a, b) => a[0] - b[0])) {
  console.log(`walls ${phase * 8}-${phase * 8 + 7}: n=${e.n} depth=${(e.depth / e.n).toFixed(2)} nodes=${(e.nodes / e.n).toFixed(0)} knps=${(e.nodes / e.ms).toFixed(0)} ms=${(e.ms / e.n).toFixed(1)} max=${e.max.toFixed(0)}`);
}
