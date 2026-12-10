import type { RoomView } from '@archive/contracts';
import { seatIdOf } from '../seat-select.ts';
import type { GomokuView } from './gomoku-model.ts';

export const gomokuOf = (view: RoomView): GomokuView | undefined =>
  view.gomoku as GomokuView | undefined;

/** My seat in the board (see seatIdOf). */
export const seatOf = (view: RoomView, gomoku: GomokuView): string => seatIdOf(view, gomoku.seats);
