import { z } from 'zod';
import { boardSchema, controlGroupSchema } from '../match-view.ts';

// Memory Poker (packages/engine/src/games/memory-hands.ts): the moves a seat sends and the table view it gets.
// The keys are the legacy ones (games/matches/private-cards.mjs), so a saved screen of the old site reads the same.

/** One move: vote for a way of choosing the duel, name an opponent, put a marker on a hidden card, or lock both. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('mode'), value: z.enum(['pick', 'stairs']) }),
  z.object({ type: z.literal('name'), target: z.string().min(1) }),
  z.object({ type: z.literal('mark'), index: z.int().min(0) }),
  z.object({ type: z.literal('lock') }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['mode', 'pick', 'observe', 'mark', 'reveal', 'finished']);

/** The table a seat sees: the rank ladder, the sixteen cards while they are face up, and the shared cards. */
export const view = z.object({
  title: z.string(),
  phase,
  dueAt: z.number().optional(),
  layout: z.literal('poker').optional(),
  help: z.string().optional(),
  boards: z.array(boardSchema),
  groups: z.array(controlGroupSchema).optional(),
  results: z.array(z.string()).optional(),
});
export type View = z.infer<typeof view>;
