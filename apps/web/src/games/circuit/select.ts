import type { RoomView } from '@archive/contracts';
import { seatIdOf } from '../seat-select.ts';
import type { CircuitView } from './circuit-model.ts';

export const circuitOf = (view: RoomView): CircuitView | undefined =>
  view.roulette as CircuitView | undefined;

/** My seat at the table (see seatIdOf). */
export const seatOf = (view: RoomView, circuit: CircuitView): string =>
  seatIdOf(view, circuit.seats);
