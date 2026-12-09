// Depth reached on three-seat first boards (rivals played by the ported expert).
import { DONE, SETUP, trioBoard, play, setupKinds, type Board } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import deep, { last } from '../deep.ts';

const strategy = deep(Object.fromEntries(new URLSearchParams(process.argv[2] ?? '')));
const byPhase = new Map<number, { n: number; depth: number; ms: number; max: number }>();
for (let g = 0; g < Number(process.argv[3] ?? 2); g += 1) {
  const random = seeded(g * 17 + 3);
  const memo = {};
  const board: Board = trioBoard();
  while (board.phase !== DONE) {
    if (board.phase === SETUP) {
      const pool = placements(board, board.turn).slice(0, 8);
      const kinds = setupKinds(board);
      play(board, { place: pool[Math.floor(random() * pool.length)]!.cell, kind: kinds[0]! });
      continue;
    }
    if (board.turn === 0) {
      const t0 = performance.now();
      const turn = strategy.decide(board, { seat: 0, budgetMs: 100, random, memo }) as never;
      const took = performance.now() - t0;
      const phase = Math.min(4, Math.floor(board.built / 10));
      const e = byPhase.get(phase) ?? { n: 0, depth: 0, ms: 0, max: 0 };
      e.n += 1; e.depth += last.depth; e.ms += took; e.max = Math.max(e.max, took);
      byPhase.set(phase, e);
      play(board, turn);
    } else play(board, expertTurn(board, random));
  }
}
for (const [phase, e] of [...byPhase].sort((a, b) => a[0] - b[0])) {
  console.log(`walls ${phase * 10}+: n=${e.n} depth=${(e.depth / e.n).toFixed(2)} ms=${(e.ms / e.n).toFixed(1)} max=${e.max.toFixed(0)}`);
}
