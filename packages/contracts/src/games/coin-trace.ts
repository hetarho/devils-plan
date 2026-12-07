import { z } from 'zod';
import { boardSchema, controlGroupSchema, entrySchema } from '../match-view.ts';

// Piggy Bank (packages/engine/src/games/coin-trace.ts): the moves a seat sends and the table view it gets.
// The keys are the legacy ones (games/matches/private-info.mjs), so a saved screen of the old site reads the same.
// Numbers and seat ids are not narrowed here: the engine refuses a bad one with the legacy reason.

/** One move: ask for a reset, add a coin, pass the bank, answer, doubt or trust an answer, dare or decline, recite a count. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('vote') }),
  z.object({ type: z.literal('coin'), index: z.number(), delta: z.number() }),
  z.object({ type: z.literal('pass'), to: z.string() }),
  z.object({ type: z.literal('claim'), value: z.number() }),
  z.object({ type: z.literal('challenge') }),
  z.object({ type: z.literal('trust') }),
  z.object({ type: z.literal('dare') }),
  z.object({ type: z.literal('decline') }),
  z.object({ type: z.literal('count'), value: z.number() }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['deposit', 'claim', 'challenge', 'reset', 'recite', 'finished']);

/** The table a seat sees: the banks on the table, the pass notice, the answer and the latest opening. */
export const view = z.object({
  layout: z.literal('bank'),
  title: z.string(),
  phase,
  dueAt: z.number().optional(),
  help: z.string(),
  boards: z.array(boardSchema),
  groups: z.array(controlGroupSchema),
  entry: entrySchema.optional(),
  results: z.array(z.string()).optional(),
});
export type View = z.infer<typeof view>;
