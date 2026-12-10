import type { RoomView } from '@archive/contracts';
import type { Park } from './garden-model.ts';

/** The park and the room turn the move is sent under, or undefined when the view holds no Garden stage. */
export function gardenOf(view: RoomView): { park: Park; turn: string; selfId: string } | undefined {
  const match = view.match;
  const park = match?.garden as Park | undefined;
  if (!match || !park || !Array.isArray(park.seats) || !Array.isArray(park.placements)) {
    return undefined;
  }
  const player = view.players.find((entry) => entry.id === view.selfId && entry.playing);
  const selfId = (player && park.seats.find((seat) => seat.name === player.name)?.id) ?? '';
  return { park, turn: match.turn, selfId };
}
