// The cheap playout policy the decision tables are judged with, and the plain-JSON form of a board for position files.
import { SETUP, setupKinds, type Board, type Turn } from './core.ts';
import { placements, prospects } from './expert.ts';
import type { Random } from '../../kit.ts';

export interface PolicyOptions {
  /** Chance of a noisy turn: one of the best `width` by the one-turn reading instead of the best. */
  epsilon: number;
  width: number;
}
export const NOISY: PolicyOptions = { epsilon: 0.25, width: 4 };

/** The playout policy: the expert's one-turn reading, with seeded noise so playouts differ. */
export function policyTurn(board: Board, random: Random, options: PolicyOptions = NOISY): Turn {
  const noisy = random() < options.epsilon;
  if (board.phase === SETUP) {
    const kinds = setupKinds(board);
    const pool = placements(board, board.turn).slice(0, noisy ? options.width * 2 : 2);
    return {
      kind: kinds[Math.floor(random() * kinds.length)] as number,
      place: (pool[Math.floor(random() * pool.length)] as { cell: number }).cell,
    };
  }
  const list = prospects(board, board.turn, true);
  const pool = noisy ? list.slice(0, options.width) : list.slice(0, 1);
  return (pool[Math.floor(random() * pool.length)] as { turn: Turn }).turn;
}

/** A board as plain JSON and back, for position files. */
export const pack = (board: Board): unknown => ({ ...board, walls: [...board.walls], occupied: [...board.occupied] });
export function unpack(data: unknown): Board {
  const raw = data as Board & { walls: number[]; occupied: number[] };
  return { ...raw, walls: Uint8Array.from(raw.walls), occupied: Uint8Array.from(raw.occupied) };
}
