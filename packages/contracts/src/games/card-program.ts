import { z } from 'zod';
import { boardSchema, controlGroupSchema } from '../match-view.ts';

// Card Janggi (packages/engine/src/games/card-program.ts): the moves a seat sends and the match view it gets.
// The keys are the legacy ones (games/matches/arena.mjs). Numbers are not narrowed here: the engine refuses a bad
// one with the legacy reason.

/**
 * One move: add a card to the order, place or move a card to a slot, return a placed card, take the last card
 * back, seal the order, move a piece with the face-up card, or pass when no piece can move.
 */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('card'), card: z.unknown() }),
  z.object({
    type: z.literal('place-card'),
    card: z.unknown(),
    index: z.unknown(),
    from: z.unknown().optional(),
  }),
  z.object({ type: z.literal('return-card'), card: z.unknown(), from: z.unknown() }),
  z.object({ type: z.literal('unpick') }),
  z.object({ type: z.literal('seal') }),
  z.object({ type: z.literal('move'), from: z.unknown(), to: z.unknown() }),
  z.object({ type: z.literal('pass') }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['program', 'reorder', 'move', 'force', 'between', 'finished']);

/** The shared board, the seat tags, the private card order while planning and the face-up cards in play. */
export const view = z.object({
  layout: z.literal('janggi'),
  phase,
  title: z.string(),
  dueAt: z.number().optional(),
  help: z.string(),
  boards: z.array(boardSchema),
  groups: z.array(controlGroupSchema),
  results: z.array(z.string()),
});
export type View = z.infer<typeof view>;
