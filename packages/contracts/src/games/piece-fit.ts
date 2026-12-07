import { z } from 'zod';
import { boardSchema, controlGroupSchema } from '../match-view.ts';

// Piece Puzzle (packages/engine/src/games/piece-fit.ts): the moves a seat sends and the table view it gets.
// The keys are the legacy ones (games/matches/workbench-pieces.mjs), so a saved screen of the old site reads the same.
// Values are not narrowed here: the engine refuses a wrong piece or square with the legacy reason.

/** One move: place a piece, take it back, turn or flip it, open a panel, or press the buzzer. */
export const action = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('place'),
    set: z.unknown(),
    piece: z.unknown(),
    anchor: z.unknown(),
    grabX: z.unknown().optional(),
    grabY: z.unknown().optional(),
  }),
  z.object({ type: z.literal('lift'), set: z.unknown(), piece: z.unknown() }),
  z.object({ type: z.literal('rotate'), set: z.unknown(), piece: z.unknown() }),
  z.object({ type: z.literal('flip'), set: z.unknown(), piece: z.unknown() }),
  z.object({ type: z.literal('panel'), set: z.unknown() }),
  z.object({ type: z.literal('buzz') }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['work', 'finished']);

/** The seat's own assembly frame and piece tray, and the finish order of the race. */
export const view = z.object({
  title: z.string(),
  phase,
  round: z.number(),
  dueAt: z.number().optional(),
  help: z.string(),
  boards: z.array(boardSchema),
  groups: z.array(controlGroupSchema),
});
export type View = z.infer<typeof view>;
