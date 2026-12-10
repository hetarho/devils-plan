import type { RoomView } from '@archive/contracts';
import { seatIdOf } from '../seat-select.ts';
import type { HeavyView } from './shelf-model.ts';

export const heavyOf = (view: RoomView): HeavyView | undefined =>
  view.heavy as HeavyView | undefined;

/** My seat at the table (see seatIdOf). */
export const seatOf = (view: RoomView, heavy: HeavyView): string => seatIdOf(view, heavy.seats);
