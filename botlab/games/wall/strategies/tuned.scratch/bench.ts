// Bench: core-only expert self-play on book openings, time per decision.
import { DONE, SETUP, duelBoard, play, setupKinds, type Board, type Turn } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';

const games = Number(process.argv[2] ?? 10);
let decisions = 0;
const t0 = performance.now();
for (let g = 0; g < games; g += 1) {
  const board: Board = duelBoard(0);
  const book = seeded(g * 7919 + 13);
  while (board.phase !== DONE) {
    let turn: Turn;
    if (board.phase === SETUP) {
      const kinds = setupKinds(board);
      const pool = placements(board, board.turn).slice(0, 8);
      turn = { kind: kinds[Math.floor(book() * kinds.length)] as number, place: (pool[Math.floor(book() * pool.length)] as { cell: number }).cell };
    } else {
      turn = expertTurn(board);
      decisions += 1;
    }
    play(board, turn);
  }
}
const ms = performance.now() - t0;
console.log(`${games} games, ${decisions} decisions, ${(ms / decisions).toFixed(2)} ms/decision, ${(ms / games).toFixed(0)} ms/game`);
