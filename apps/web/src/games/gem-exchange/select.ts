import type { RoomView } from '@archive/contracts';
import { seatIdOf } from '../seat-select.ts';
import type { GemTable, GemView } from './gem-model.ts';

/** The game's table as the room view carries it, or undefined when the view holds another game's. */
export function gemOf(view: RoomView): GemView | undefined {
  const match = view.match;
  const table = match?.table as GemTable | undefined;
  if (!match || !table || !Array.isArray(table.seats)) return undefined;
  return match as unknown as GemView;
}

/** My seat at the table (see seatIdOf). */
export const seatOf = (view: RoomView, game: GemView): string => seatIdOf(view, game.table.seats);
