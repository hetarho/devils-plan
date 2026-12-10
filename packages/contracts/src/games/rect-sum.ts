import { RECT_ANSWER_LIMIT } from '@archive/engine/display';
import { z } from 'zod';
import { matchViewSchema } from '../match-view.ts';

// Count the Rectangles (packages/engine/src/games/rect-sum.ts): the moves a seat sends and the match view it gets.

/** Sit at a table of three or play alone; buzz; call the count, or null when the answer time ran out. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('join'), team: z.union([z.int().nonnegative(), z.literal('solo')]) }),
  z.object({ type: z.literal('buzz') }),
  z.object({ type: z.literal('say'), value: z.int().min(0).max(RECT_ANSWER_LIMIT).nullable() }),
]);
export type Action = z.infer<typeof action>;

export const view = matchViewSchema.extend({
  phase: z.enum(['teams', 'race', 'guess', 'point', 'finished']),
  results: z.array(z.string()),
});
export type View = z.infer<typeof view>;
