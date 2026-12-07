import { z } from 'zod';
import { puzzleView, requestAction } from './observation.ts';

// Flags Around the World (packages/engine/src/games/flag-memory.ts): the moves a seat sends and the puzzle payload
// the room view carries (the whole view of the game is `observationView` in ./observation.ts).

/** Keep a draft while choosing, submit the picked flags, or (host) move on. */
export const action = requestAction;
export type Action = z.infer<typeof action>;

/** The flash sequence, the blank interval, the image-only board and its result. */
export const view = puzzleView
  .extend({
    phase: z.enum(['observe', 'choose', 'result']),
    answerWindow: z.int(),
  })
  .optional();
export type View = z.infer<typeof view>;
