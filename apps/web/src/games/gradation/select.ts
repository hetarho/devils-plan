import type { RoomView } from '@archive/contracts';
import { seatIdOf } from '../seat-select.ts';
import type { GradationTable, GradationView } from './gradation-model.ts';

/** The game's table as the room view carries it, or undefined when the view holds another game's. */
export function gradationOf(view: RoomView): GradationView | undefined {
  const match = view.match;
  const table = match?.table as GradationTable | undefined;
  if (!match || !table || !Array.isArray(table.pair) || !Array.isArray(table.stand))
    return undefined;
  return match as unknown as GradationView;
}

/** My seat at the table (see seatIdOf). */
export const seatOf = (view: RoomView, game: GradationView): string =>
  seatIdOf(view, game.table.seats);
