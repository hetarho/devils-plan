import type { RoomView } from '@archive/contracts';
import { seatIdOf } from '../seat-select.ts';
import type { WallView } from './wall-model.ts';

export const wallOf = (view: RoomView): WallView | undefined => view.wall as WallView | undefined;

/** My seat in the board (see seatIdOf). */
export const seatOf = (view: RoomView, wall: WallView): string => seatIdOf(view, wall.seats);

/** The AI label of each wall seat whose room player holds an AI choice, keyed by wall seat id (ADMIN-2). */
export function aiLabelsOf(
  view: RoomView,
  wall: WallView,
  label: (value: string | null | undefined) => string,
): Map<string, string> {
  const labels = new Map<string, string>();
  for (const player of view.players) {
    const text = label(player.botAi);
    const seat = text ? wall.seats.find((entry) => entry.name === player.name) : undefined;
    if (seat) labels.set(seat.id, text);
  }
  return labels;
}
