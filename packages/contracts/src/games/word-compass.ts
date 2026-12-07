import { z } from 'zod';
import { boardSchema, controlGroupSchema, entrySchema } from '../match-view.ts';

// Hidden Word (packages/engine/src/games/word-compass.ts): the moves a seat sends and the table view it gets.
// The keys are the legacy ones (games/matches/hidden-word.mjs), so a saved screen of the old site reads the same.
// Words are not narrowed here: the engine refuses a missing or wrong one with the legacy reason.

/** One move: pick an envelope or a word, check a word's similarity, give a hint, or write one or two answers. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('envelope'), index: z.number() }),
  z.object({ type: z.literal('choose'), value: z.unknown() }),
  z.object({ type: z.literal('probe'), value: z.unknown() }),
  z.object({ type: z.literal('hint'), value: z.unknown() }),
  z.object({ type: z.literal('guess'), value: z.unknown() }),
  z.object({ type: z.literal('use-piece') }),
  z.object({ type: z.literal('draft-guess'), value: z.unknown() }),
  z.object({ type: z.literal('extra-guess'), value: z.unknown() }),
  z.object({ type: z.literal('single-guess') }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['envelopes', 'choose', 'hints', 'guesses', 'scored', 'finished']);

/** The table a seat sees: the seats, the hints with their similarity, the stakes, the answers and its own controls. */
export const view = z.object({
  layout: z.literal('word'),
  title: z.string(),
  phase,
  dueAt: z.number().optional(),
  help: z.string().optional(),
  boards: z.array(boardSchema),
  // The second-answer controls are a group without a label.
  groups: z.array(controlGroupSchema.extend({ label: z.string().optional() })).optional(),
  entry: entrySchema.optional(),
});
export type View = z.infer<typeof view>;
