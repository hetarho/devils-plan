import { z } from 'zod';
import { boardSchema, controlGroupSchema } from '../match-view.ts';

// Symmetry Puzzle (packages/engine/src/games/symmetric.ts): the moves a seat sends and the bench view it gets.
// The keys are the legacy ones (games/matches/workbench-symmetry.mjs), so a saved screen of the old site reads the same.
// Values are not narrowed here: the engine refuses a wrong colour or piece with the legacy reason.

/** One move: pose a piece, open a colour set, or press the buzzer. A piece never flips. */
export const action = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('pose'),
    set: z.unknown(),
    piece: z.unknown(),
    x: z.unknown(),
    y: z.unknown(),
    angle: z.unknown(),
  }),
  z.object({ type: z.literal('panel'), set: z.unknown() }),
  z.object({ type: z.literal('buzz') }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['work', 'finished']);

const benchPiece = z.object({
  piece: z.number(),
  outline: z.array(z.tuple([z.number(), z.number()])),
  x: z.number(),
  y: z.number(),
  angle: z.number(),
});

/** The seat's own bench: one colour set at a time, each piece's pose, and whether the bench is locked. */
const bench = z.object({
  width: z.number(),
  height: z.number(),
  sets: z.array(z.object({ label: z.string(), tone: z.string() })),
  set: z.number(),
  pieces: z.array(benchPiece),
  locked: z.boolean(),
});

export type Bench = z.infer<typeof bench>;

/** The rules, the finish order of the race and, for a seat, its bench. */
export const view = z.object({
  title: z.string(),
  phase,
  round: z.number(),
  dueAt: z.number().optional(),
  rules: z.string(),
  help: z.string(),
  boards: z.array(boardSchema),
  groups: z.array(controlGroupSchema),
  bench: bench.optional(),
});
export type View = z.infer<typeof view>;
