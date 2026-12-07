import { z } from 'zod';

// Point Gomoku (packages/engine/src/games/link-auction.ts): the moves a seat sends and the board view it gets.
// The keys are the legacy ones (games/gomoku.mjs), so a saved screen of the old site reads the same.

const point = z.int().min(0).max(360);

/** Mark three empty points on one line by its two ends, or put at least one coin on each marked point. */
export const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('target'), start: point, end: point }),
  z.object({
    action: z.literal('bid'),
    coins: z.tuple([z.int().min(1), z.int().min(1), z.int().min(1)]),
  }),
]);
export type Action = z.infer<typeof action>;

const cells = z.array(point);

/** The board a seat sees: stones, the marked points, its own coins and bid (never the others'), and the result. */
export const view = z.object({
  size: z.literal(19),
  board: z.array(z.int().nonnegative().nullable()).length(361),
  phase: z.enum(['target', 'bid', 'finished']),
  round: z.int().positive(),
  turn: z.int().positive(),
  dueAt: z.number().nullable(),
  activeId: z.string().nullable(),
  selectorId: z.string().nullable(),
  seats: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      bot: z.boolean().default(false),
      color: z.int().nonnegative(),
      locked: z.boolean(),
    }),
  ),
  coins: z.int().nonnegative().optional(),
  bid: z.array(z.int().min(1)).length(3).nullable(),
  marks: cells,
  last: z.object({ cells, round: z.int().positive() }).nullable(),
  result: z
    .object({
      winners: z.array(z.string()),
      lines: z.array(z.array(point).length(5)),
      reason: z.enum(['five', 'tie', 'blocked', 'left']),
      ranking: z.array(z.string()),
      pieces: z.record(z.string(), z.int().nonnegative()),
    })
    .nullable(),
});
export type View = z.infer<typeof view>;
