// Template strategy: take the best turn by the expert's one-turn reading (no look-ahead). Copy this file to start.
import { SETUP, setupKinds, type Board, type Turn } from '../core.ts';
import { placements, prospects } from '../expert.ts';
import type { WallStrategy } from '../lab.ts';

const strategy: WallStrategy = {
  name: 'greedy',
  decide(board: Board, { seat, random }): Turn {
    if (board.phase === SETUP) {
      // best placement cell; the kind is free on the three-seat board (one square and one round pawn per seat)
      const best = placements(board, seat)[0] as { cell: number };
      const kinds = setupKinds(board);
      return { place: best.cell, kind: kinds[Math.floor(random() * kinds.length)] as number };
    }
    return (prospects(board, seat, true)[0] as { turn: Turn }).turn;
  },
};
export default strategy;
