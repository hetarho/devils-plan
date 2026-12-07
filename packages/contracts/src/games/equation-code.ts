import { z } from 'zod';
import { boardSchema, controlGroupSchema, entrySchema } from '../match-view.ts';

// Equation Code (packages/engine/src/games/equation-code.ts): the moves a seat sends and the table view it gets.
// The keys are the legacy ones (games/matches/private-duels.mjs), so a saved screen of the old site reads the same.
// Equations are not narrowed here: the engine refuses one that breaks the card with the legacy reason.

/** One move: add a tile to the slots, erase one, or seal the equation or guess (typed or assembled). */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('tile'), token: z.unknown() }),
  z.object({ type: z.literal('erase'), index: z.unknown() }),
  z.object({ type: z.literal('lock'), value: z.unknown().optional() }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['seal', 'signals', 'rematch', 'finished']);

/** The table a seat sees: the seats, its sealed equation, its slots, every colour row and at the end the answers. */
export const view = z.object({
  title: z.string(),
  phase,
  dueAt: z.number().optional(),
  help: z.string(),
  boards: z.array(boardSchema),
  groups: z.array(controlGroupSchema),
  entry: entrySchema.optional(),
});
export type View = z.infer<typeof view>;
