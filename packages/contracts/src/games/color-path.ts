import { z } from 'zod';
import { boardSchema, controlGroupSchema } from '../match-view.ts';

// Color Link (packages/engine/src/games/color-path.ts): the moves a seat sends and the match view it gets.
// The keys are the legacy ones (games/matches/arena.mjs). Numbers are not narrowed here: the engine refuses a bad
// one with the legacy reason.

/**
 * One move: choose who places first, place a coloured piece, declare the board impossible, or in a proof pick a
 * colour, trace a cell, end a lone colour's route, undo a step, erase a route or concede.
 */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('lead'), first: z.unknown() }),
  z.object({ type: z.literal('place'), color: z.unknown(), cell: z.unknown() }),
  z.object({ type: z.literal('challenge') }),
  z.object({ type: z.literal('trace-color'), color: z.unknown() }),
  z.object({ type: z.literal('trace'), cell: z.unknown() }),
  z.object({ type: z.literal('end-trace') }),
  z.object({ type: z.literal('undo') }),
  z.object({ type: z.literal('erase'), color: z.unknown() }),
  z.object({ type: z.literal('concede') }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['place', 'lead', 'proof', 'finished']);

/** The link board (and the last round's board while choosing the lead), the seat's controls and the scores. */
export const view = z.object({
  phase,
  title: z.string(),
  dueAt: z.number().optional(),
  help: z.union([z.string(), z.array(z.string())]),
  boards: z.array(boardSchema),
  groups: z.array(controlGroupSchema),
  results: z.array(z.string()),
});
export type View = z.infer<typeof view>;
