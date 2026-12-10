import { z } from 'zod';
import { boardSchema, controlGroupSchema } from '../match-view.ts';

// Gradation (packages/engine/src/games/gradation.ts): the moves a seat sends and the table view it gets.
// The keys are the legacy ones (games/matches/private-duels.mjs), so a saved screen of the old site reads the same.
// Values are not narrowed here: the engine refuses a wrong cube or cup with the legacy reason.

/** One move: put a cube in the cups, take one out, close the screen, or show a cup in the duel. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('add'), value: z.unknown(), place: z.unknown().optional() }),
  z.object({ type: z.literal('remove'), index: z.unknown().optional() }),
  z.object({ type: z.literal('lock') }),
  z.object({ type: z.literal('cup'), index: z.unknown() }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['set-cups', 'play-cup', 'reveal-cups', 'finished']);

/** The picture table of the gradation screen: the same facts as the boards, as numbers and ids. */
const table = z.object({
  phase,
  duel: z.int(),
  round: z.int(),
  rounds: z.int(),
  limit: z.int(),
  goal: z.int(),
  leading: z.string().nullable(),
  actor: z.string().nullable(),
  pair: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      captures: z.int(),
      locked: z.boolean(),
      left: z.array(z.int()),
    }),
  ),
  seats: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      points: z.int(),
      streak: z.int(),
      left: z.boolean(),
      waiting: z.int().nullable(),
    }),
  ),
  mine: z
    .object({
      tray: z.array(z.int()),
      used: z.array(z.int()),
      total: z.int(),
      locked: z.boolean(),
      cubes: z.array(z.object({ value: z.int(), left: z.int(), add: z.boolean() })),
    })
    .nullable(),
  stand: z.array(z.object({ id: z.string(), cup: z.int(), value: z.int().nullable() })),
  samples: z.array(
    z.object({
      cups: z.array(z.object({ id: z.string(), cup: z.int(), value: z.int() })),
      winner: z.string().nullable(),
    }),
  ),
  log: z.array(
    z.object({
      names: z.array(z.string()),
      totals: z.array(z.int()),
      winner: z.string().nullable(),
    }),
  ),
});

export type Table = z.infer<typeof table>;

/** The table a seat sees: the seats and duel, the colours left, its own cups, the stand and the past rounds. */
export const view = z.object({
  table: table.optional(),
  title: z.string(),
  phase,
  dueAt: z.number().optional(),
  help: z.string(),
  boards: z.array(boardSchema),
  groups: z.array(controlGroupSchema),
});
export type View = z.infer<typeof view>;
