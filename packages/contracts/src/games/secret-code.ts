import { z } from 'zod';
import { boardSchema, controlGroupSchema, entrySchema } from '../match-view.ts';

// Secret Code (packages/engine/src/games/secret-code.ts): the moves a seat sends and the table view it gets.
// The keys are the legacy ones (games/matches/private-cards.mjs), so a saved screen of the old site reads the same.

/** One move: buzz, skip the problem, place or lift a card in the rack, lock the rack, or say the code. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('buzz') }),
  z.object({ type: z.literal('skip') }),
  z.object({ type: z.literal('pick'), card: z.string().min(1) }),
  z.object({ type: z.literal('place'), card: z.string().min(1), index: z.int().min(0).optional() }),
  z.object({ type: z.literal('remove'), index: z.int().min(0) }),
  z.object({ type: z.literal('lock') }),
  z.object({ type: z.literal('say'), value: z.string() }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['deduce', 'buzz', 'pause', 'finished']);

/** The table a seat sees: the clue cards, the labelled deck, its own rack and who has survived. */
export const view = z.object({
  layout: z.literal('code'),
  title: z.string(),
  phase,
  dueAt: z.number().optional(),
  help: z.string(),
  boards: z.array(boardSchema),
  groups: z.array(controlGroupSchema),
  entry: entrySchema.optional(),
});
export type View = z.infer<typeof view>;
