import { asc, eq, lt } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { type Clock, ROOM_LIMITS, type Room, type Store, memoryStore } from '../rooms/index.ts';
import { rooms, seats } from './schema.ts';

// The PostgreSQL store (ARCH-9). Reads stay in memory so the rooms keep their synchronous Store; every
// change is queued and written per room once per event-loop turn, so a burst of changes to one room
// costs one write. At boot the rooms younger than `ROOM_LIMITS.idleMs` are read back.

/** Any Drizzle PostgreSQL database: postgres.js in production, PGlite in tests. */
export type Database = PgDatabase<PgQueryResultHKT>;

export interface PersistentStore extends Store {
  /** Writes every queued change now; resolves once the database holds them. */
  flush(): Promise<void>;
}

export interface PgStoreOptions {
  clock: Clock;
  /** A failed write; its rooms stay queued and are written again. */
  onError?: (error: unknown) => void;
}

function logWriteError(error: unknown): void {
  console.error('room write failed', error);
}

/** How long a failed write waits before it is tried again. */
const RETRY_MS = 1000;

/** The seat tokens a room issued, as the `seats` table keeps them (PLAY-13). */
function seatRows(room: Room) {
  return room.players.flatMap((player) =>
    player.token && player.deviceId
      ? [{ token: player.token, room: room.code, seat: player.slot, device: player.deviceId }]
      : [],
  );
}

/** Writes one turn's changes in one transaction; null deletes the room and, by cascade, its seats. */
async function write(db: Database, batch: readonly (readonly [string, Room | null])[]) {
  await db.transaction(async (tx) => {
    for (const [code, room] of batch) {
      if (!room) {
        await tx.delete(rooms).where(eq(rooms.code, code));
        continue;
      }
      const updatedAt = new Date(room.updated);
      await tx
        .insert(rooms)
        .values({ code, state: room, updatedAt, createdAt: updatedAt })
        .onConflictDoUpdate({ target: rooms.code, set: { state: room, updatedAt } });
      await tx.delete(seats).where(eq(seats.room, code));
      const held = seatRows(room);
      if (held.length > 0) await tx.insert(seats).values(held);
    }
  });
}

/** Opens the store over `db`: drops rooms idle too long, then reads back the rest, oldest first. */
export async function pgStore(db: Database, options: PgStoreOptions): Promise<PersistentStore> {
  const { clock, onError = logWriteError } = options;
  await db.delete(rooms).where(lt(rooms.updatedAt, new Date(clock.now() - ROOM_LIMITS.idleMs)));
  const memory = memoryStore();
  const rows = await db
    .select({ state: rooms.state })
    .from(rooms)
    .orderBy(asc(rooms.createdAt), asc(rooms.code));
  for (const { state } of rows) memory.set(state);

  /** The latest change per room since the last write; null is a removal. */
  const pending = new Map<string, Room | null>();
  let scheduled = false;
  let writing: Promise<void> = Promise.resolve();

  function flush(): Promise<void> {
    scheduled = false;
    if (pending.size === 0) return writing;
    const batch = [...pending];
    pending.clear();
    writing = writing.then(() =>
      write(db, batch).catch((error: unknown) => {
        onError(error);
        // A later change to the same room supersedes the failed one; the rest go out again.
        for (const [code] of batch)
          if (!pending.has(code)) pending.set(code, memory.get(code) ?? null);
        setTimeout(schedule, RETRY_MS).unref();
      }),
    );
    return writing;
  }

  function schedule(): void {
    if (scheduled) return;
    scheduled = true;
    setImmediate(() => void flush());
  }

  return {
    get: (code) => memory.get(code),
    set(room) {
      memory.set(room);
      pending.set(room.code, room);
      schedule();
    },
    delete(code) {
      memory.delete(code);
      pending.set(code, null);
      schedule();
    },
    rooms: () => memory.rooms(),
    size: () => memory.size(),
    flush,
  };
}
