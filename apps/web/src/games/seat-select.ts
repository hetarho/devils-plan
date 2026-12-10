import type { RoomView } from '@archive/contracts';

/**
 * My seat at a table: the engine names its seats by their place, not by the room's player IDs, and a name is unique
 * in a room, so the seat that carries my name is mine. A viewer without a seat gets an empty ID.
 */
export function seatIdOf(view: RoomView, seats: readonly { id: string; name: string }[]): string {
  const me = view.players.find((player) => player.id === view.selfId);
  return (me && seats.find((seat) => seat.name === me.name)?.id) ?? '';
}
