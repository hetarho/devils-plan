import { z } from 'zod';
import { boardSchema, controlGroupSchema } from '../match-view.ts';

// The God's Test (packages/engine/src/games/magic.ts): the moves the challenger sends and the table view each seat gets.
// The keys are the legacy ones (games/matches/workbench-pieces.mjs), so a saved screen of the old site reads the same.
// Values are not narrowed here: the engine refuses a wrong tile or square with the legacy reason.

/** One move: place a tile on a square, take it back, or choose the reward after passing. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('place'), block: z.unknown(), cell: z.unknown() }),
  z.object({ type: z.literal('retrieve'), block: z.unknown() }),
  z.object({ type: z.literal('reward'), choice: z.unknown() }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['work', 'reward', 'finished']);

/** The challenger's 7×7 board and tiles; every other seat sees only how the challenge stands. */
export const view = z.object({
  title: z.string(),
  phase,
  round: z.number(),
  dueAt: z.number().optional(),
  help: z.string(),
  boards: z.array(boardSchema),
  groups: z.array(controlGroupSchema),
});
export type View = z.infer<typeof view>;
