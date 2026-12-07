import type { Room } from './model.ts';

// The outside world the rooms reach through, injected into createApp (ARCH-6).

export interface Clock {
  now(): number;
}

export interface Ids {
  /** A six-digit room code. */
  roomCode(): string;
  /** A player ID. */
  playerId(): string;
  /** A 48-character hex seat token. */
  seatToken(): string;
}

/** Where rooms live. `set` is called after every change so a persistent store can write the room. */
export interface Store {
  get(code: string): Room | undefined;
  set(room: Room): void;
  delete(code: string): void;
  /** Every room, oldest first. */
  rooms(): Room[];
  size(): number;
}

/** The in-memory store; T161 persists rooms behind the same interface. */
export function memoryStore(): Store {
  const rooms = new Map<string, Room>();
  return {
    get: (code) => rooms.get(code),
    set: (room) => {
      rooms.set(room.code, room);
    },
    delete: (code) => {
      rooms.delete(code);
    },
    rooms: () => [...rooms.values()],
    size: () => rooms.size,
  };
}
