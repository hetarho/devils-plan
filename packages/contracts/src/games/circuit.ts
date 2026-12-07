import { z } from 'zod';

// Russian Roulette (packages/engine/src/games/circuit.ts): the moves a seat sends and the table view it gets.
// The keys are the legacy ones (games/roulette.mjs), so a saved screen of the old site reads the same.
// Numbers are not narrowed here: the engine refuses a bad one with the legacy reason.

/** One turn: a public or private check of two neighbouring tiles, a ring turn, or a deposit into the shared pool. */
export const action = z.object({
  tool: z.string(),
  tile: z.number().optional(),
  amount: z.number().optional(),
});
export type Action = z.infer<typeof action>;

const tool = z.object({
  label: z.string(),
  cost: z.number().optional(),
  pair: z.boolean().optional(),
  steps: z.number().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
});

/** One line of the shared history. A private action reaches other seats as a bare "비공개 행동" line. */
const event = z.object({
  turn: z.number(),
  actor: z.string(),
  name: z.string(),
  label: z.string(),
  tool: z.string().optional(),
  timedOut: z.boolean().optional(),
  tiles: z.array(z.object({ tile: z.number(), penalty: z.boolean() })).optional(),
  amount: z.number().optional(),
  swapped: z.boolean().optional(),
  forfeited: z.boolean().optional(),
  pair: z.array(z.number()).optional(),
});

/** The table a seat sees: the ring, the seats on it, the shared history and the seat's own credits. */
export const view = z.object({
  credits: z.number().optional(),
  activeId: z.string().nullable(),
  round: z.number(),
  tileCount: z.number(),
  penaltyCount: z.number(),
  exhaustionLimit: z.number(),
  positions: z.array(z.number()),
  turn: z.number(),
  dueAt: z.number(),
  choosing: z.boolean(),
  tools: z.record(z.string(), tool),
  seats: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      bot: z.boolean(),
      position: z.number(),
      tile: z.number(),
    }),
  ),
  log: z.array(event),
  opened: z
    .array(z.object({ tile: z.number(), id: z.string().nullable(), penalty: z.boolean() }))
    .optional(),
  result: z.array(z.object({ id: z.string(), survived: z.boolean() })).nullable(),
});
export type View = z.infer<typeof view>;
