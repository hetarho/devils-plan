import { z } from 'zod';
import { matchViewSchema } from '../match-view.ts';

// Spot the Difference (packages/engine/src/games/spot-diff.ts): the moves a seat sends and the match view it gets.

/** Done memorising; toggle a marker on one of the sixteen places; lock the markers. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('mark'), cell: z.int().min(0).max(15) }),
  z.object({ type: z.literal('lock') }),
]);
export type Action = z.infer<typeof action>;

export const view = matchViewSchema.extend({
  phase: z.enum(['observe', 'curtain', 'mark', 'review', 'finished']),
  results: z.array(z.string()),
});
export type View = z.infer<typeof view>;
