import { z } from 'zod';

// Heavy 13 (packages/engine/src/games/shelf.ts): the moves a seat sends and the table view it gets. The keys
// are the legacy ones (games/heavy-table.mjs), so a saved screen of the old site reads the same.

/** Commit a rock weight with a colour chip, pass the turn once, or place the rock on a stand. */
export const action = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('select'),
    weight: z.int().min(0).max(6),
    tint: z.int().min(0).max(3),
  }),
  z.object({ action: z.literal('pass') }),
  z.object({ action: z.literal('place'), stack: z.int().min(0).max(2) }),
]);
export type Action = z.infer<typeof action>;

const choice = z.object({ weight: z.int(), tint: z.int() });

/** The match result keyed by seat id: the legacy shape the golden records pin. */
const result = z.object({
  winners: z.array(z.string()),
  ranking: z.array(z.string()),
  scores: z.record(z.string(), z.number()),
  pieces: z.record(z.string(), z.int()),
});

/** The table a seat sees: the shared stands, every seat's standing and the seat's own inventory. */
export const view = z.object({
  phase: z.enum(['select', 'reveal', 'place', 'finished']),
  turn: z.int().positive(),
  round: z.int().positive(),
  limit: z.int().positive(),
  stacks: z.array(z.array(z.int())),
  placed: z.array(
    z.object({
      id: z.string(),
      weight: z.int(),
      tint: z.int(),
      stack: z.int(),
      round: z.int(),
      penalty: z.int(),
    }),
  ),
  result: result.nullable(),
  dueAt: z.number().nullable(),
  firstId: z.string(),
  seats: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      bot: z.boolean(),
      penalty: z.int().nonnegative(),
      passed: z.boolean(),
      departed: z.boolean(),
      locked: z.boolean(),
      chip: z.int().optional(),
      choice: choice.optional(),
    }),
  ),
  activeId: z.string().nullable(),
  forced: z.boolean(),
  order: z.array(z.string()),
  /** Only the viewing seat's own unused rocks and chips; a spectator has none. */
  inventory: z.object({ chips: z.array(z.int()), cards: z.array(z.int()) }).optional(),
});
export type View = z.infer<typeof view>;
