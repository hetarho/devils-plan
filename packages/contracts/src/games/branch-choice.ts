import { z } from 'zod';
import { boardSchema, controlGroupSchema, entrySchema } from '../match-view.ts';
import * as garden from './garden.ts';
import * as rectSum from './rect-sum.ts';

// Either Or (packages/engine/src/games/branch-choice.ts): the moves a seat sends and the match view it gets.
// The keys are the legacy ones (games/matches/economy-either.mjs). The rectangles stage and the extra duel take the
// Count the Rectangles moves; Memory Poker's moves join here when its engine is ported (memory-hands).

/** A vote (with the pieces pledged at choice 9), a cube count, a captain vote, the token, or a Garden move. */
const own = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('vote'),
    choice: z.union([z.literal(0), z.literal(1)]),
    pieces: z.int().nonnegative().optional(),
  }),
  z.object({ type: z.literal('count'), value: z.int().min(1).max(250) }),
  z.object({ type: z.literal('captain'), target: z.string() }),
  z.object({ type: z.literal('token'), target: z.string().nullable() }),
  z.object({ type: z.literal('garden'), gardenTurn: z.int().positive(), move: garden.action }),
]);
export const action = z.union([own, rectSum.action]);
export type Action = z.infer<typeof action>;

const phase = z.enum([
  'vote',
  'cubes',
  'rectangles',
  'captain',
  'duel',
  'garden',
  'token',
  'poker',
  'finished',
]);

/** The table of every stage: standings and history boards, the seat's controls, and the stage's own payload. */
export const view = z.looseObject({
  title: z.string(),
  phase,
  dueAt: z.number().optional(),
  help: z.union([z.string(), z.array(z.string())]).optional(),
  boards: z.array(boardSchema),
  groups: z.array(controlGroupSchema),
  entry: entrySchema.optional(),
  results: z.array(z.string()).optional(),
  /** The cube stage's turning assembly, shared by every seat from the moment the stage opened. */
  cube: z
    .object({ board: z.array(z.array(z.int().nonnegative())), startedAt: z.number() })
    .optional(),
  garden: garden.view.optional(),
});
export type View = z.infer<typeof view>;
