import type { RoomView } from '@archive/contracts';
import type { Bench, SymmetricView } from './symmetric-model.ts';

/** The game's view as the room view carries it, or undefined when the view holds another game's. */
export function symmetricOf(view: RoomView): SymmetricView | undefined {
  const match = view.match;
  const bench = match?.bench as Bench | undefined;
  const boards = match?.boards;
  if (!match || !Array.isArray(boards) || (bench && !Array.isArray(bench.pieces))) return undefined;
  return match as unknown as SymmetricView;
}
