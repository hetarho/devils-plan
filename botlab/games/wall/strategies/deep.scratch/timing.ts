// Per-decision wall time through decide() in a fresh process, as the arena measures it.
import { DONE, SETUP, duelBoard, play, type Board } from '../../core.ts';
import { expertTurn } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import deep from '../deep.ts';

const spec = process.argv[2] ?? '';
const strategy = deep(Object.fromEntries(new URLSearchParams(spec)));
const times: number[] = [];
for (let g = 0; g < Number(process.argv[3] ?? 2); g += 1) {
  const random = seeded(g * 13 + 1);
  const memo = {};
  const board: Board = duelBoard(0);
  while (board.phase !== DONE) {
    if (board.turn === 0 || board.phase === SETUP) {
      const t0 = performance.now();
      const turn = strategy.decide(board, { seat: board.turn, budgetMs: 100, random, memo }) as never;
      times.push(performance.now() - t0);
      play(board, turn);
    } else play(board, expertTurn(board, random));
  }
}
console.log(times.map((t) => t.toFixed(0)).join(' '));
console.log(`mean ${(times.reduce((a, b) => a + b, 0) / times.length).toFixed(1)} max ${Math.max(...times).toFixed(0)}`);
