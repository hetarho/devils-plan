import type { RoomView } from '@archive/contracts';
import { seatIdOf } from '../seat-select.ts';
import type { AuctionTable, AuctionView } from './auction-model.ts';

/** The game's table as the room view carries it, or undefined when the view holds another game's. */
export function auctionOf(view: RoomView): AuctionView | undefined {
  const match = view.match;
  const table = match?.table as AuctionTable | undefined;
  if (!match || !table || !Array.isArray(table.card) || !Array.isArray(table.record)) {
    return undefined;
  }
  return match as unknown as AuctionView;
}

/** My seat at the table (see seatIdOf). */
export const seatOf = (view: RoomView, game: AuctionView): string =>
  seatIdOf(view, game.table.seats);
