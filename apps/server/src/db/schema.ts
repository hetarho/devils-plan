import { index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import type { Room } from '../rooms/index.ts';

// The rooms as PostgreSQL keeps them (ARCH-9): one JSON row per room, written after every change, and
// the seat tokens it issued. drizzle-kit generates the committed migrations in ../../drizzle from here.

export const rooms = pgTable(
  'rooms',
  {
    code: text('code').primaryKey(),
    state: jsonb('state').$type<Room>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull(),
    /** When the room was opened; restores the room list's order (newest first). */
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [index('rooms_updated_at_idx').on(table.updatedAt)],
);

/** A seat token issued at join, bound to the room, the seat and the device (PLAY-13). */
export const seats = pgTable(
  'seats',
  {
    token: text('token').primaryKey(),
    room: text('room')
      .notNull()
      .references(() => rooms.code, { onDelete: 'cascade' }),
    seat: integer('seat').notNull(),
    device: text('device').notNull(),
  },
  (table) => [index('seats_room_idx').on(table.room)],
);
