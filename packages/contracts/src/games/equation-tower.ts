import { z } from 'zod';
import { boardSchema, controlGroupSchema, entrySchema } from '../match-view.ts';

// Equation Tower (packages/engine/src/games/equation-tower.ts): the moves a seat sends and the tower view it gets.
// The keys are the legacy ones (games/matches/workbench-tower.mjs), so a saved screen of the old site reads the same.
// Numbers are not narrowed here: the engine refuses a bad one with the legacy reason.

/** One move: buzz or skip in the bidding, declare a move limit, then pick, flip and place stacks or give up. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('buzz') }),
  z.object({ type: z.literal('skip') }),
  z.object({ type: z.literal('limit'), limit: z.unknown() }),
  z.object({ type: z.literal('select'), from: z.unknown(), count: z.unknown() }),
  z.object({ type: z.literal('reverse') }),
  z.object({ type: z.literal('place'), to: z.unknown() }),
  z.object({
    type: z.literal('stack'),
    from: z.unknown(),
    to: z.unknown(),
    count: z.unknown(),
    flip: z.unknown().optional(),
  }),
  z.object({ type: z.literal('pass') }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['bid', 'declare', 'build', 'finished']);

/** The shared tower board, the score board, the controls of the seat's step and the limit entry. */
export const view = z.object({
  phase,
  round: z.number(),
  title: z.string(),
  dueAt: z.number().optional(),
  help: z.string(),
  boards: z.array(boardSchema),
  groups: z.array(controlGroupSchema),
  entry: entrySchema.optional(),
  results: z.array(z.string()),
});
export type View = z.infer<typeof view>;
