import { z } from 'zod';
import { puzzleView, requestAction } from './observation.ts';

// Cube Count (packages/engine/src/games/cube-count.ts): the moves a seat sends and the puzzle payload the room
// view carries (the whole view of the game is `observationView` in ./observation.ts).

/** Enter the total cube count, or (host) move on. */
export const action = requestAction;
export type Action = z.infer<typeof action>;

/** Absent while the room is in its lobby, before a game's first round. The turning assembly's layers, and its total once the round is over. */
export const view = puzzleView
  .extend({
    board: z.array(z.array(z.int())),
    input: z.object({ mode: z.literal('number'), min: z.int(), max: z.int() }),
  })
  .optional();
export type View = z.infer<typeof view>;
