import { z } from 'zod';

// Wall Go (packages/engine/src/games/boundary.ts): the moves a seat sends and the board view it gets. The
// keys are the legacy ones (games/wall-board.mjs), so a saved screen of the old site reads the same.

const cell = z.int().min(0).max(48);
const kind = z.enum(['square', 'circle']);

/** Place a pawn, move a pawn (breaking at most one wall on the way), or build a wall beside the moved pawn. */
export const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('setup'), kind: kind.optional(), cell }),
  z.object({
    action: z.literal('move'),
    from: cell,
    to: cell,
    break: z.string().nullish(),
  }),
  z.object({ action: z.literal('wall'), edge: z.string() }),
]);
export type Action = z.infer<typeof action>;

const botLevel = z.enum(['beginner', 'easy', 'normal', 'hard', 'expert']);

const pawn = z.object({ id: z.string(), color: z.int().nonnegative(), kind, cell });

const standing = z.object({
  id: z.string(),
  points: z.int().nonnegative(),
  biggest: z.int().nonnegative(),
  left: z.boolean().optional(),
});

/** The board a seat sees: pawns, walls, and (for the seat in turn) its legal moves or wall edges. */
export const view = z.object({
  size: z.literal(7),
  turn: z.int().positive(),
  phase: z.enum(['setup', 'move', 'wall', 'finished']),
  round: z.int().min(1).max(2),
  duel: z.boolean(),
  survivor: z.string().optional(),
  activeId: z.string().nullable(),
  seats: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      color: z.int().nonnegative(),
      bot: z.boolean(),
      botDifficulty: botLevel.optional(),
      breaker: z.boolean(),
      left: z.boolean(),
    }),
  ),
  pieces: z.array(pawn),
  walls: z.array(z.string()),
  dueAt: z.number().nullable(),
  setupKind: kind.nullable(),
  setupKinds: z.array(kind),
  moves: z.array(z.object({ from: cell, to: cell, break: z.string().optional() })),
  borders: z.array(z.object({ from: cell, to: cell, edge: z.string() })),
  moved: cell.nullable(),
  skipped: z.array(z.string()),
  standings: z.array(standing).nullable(),
  closing: z.object({ walls: z.array(z.string()), pieces: z.array(pawn) }).nullable(),
  result: z
    .object({
      winners: z.array(z.string()),
      ranking: z.array(z.string()),
      scores: z.array(standing),
      pieces: z.record(z.string(), z.int().nonnegative()),
    })
    .nullable(),
  /** `classic` on the season 2 rules (GAMES-14); absent on the season 3 rules. */
  variant: z.literal('classic').optional(),
});
export type View = z.infer<typeof view>;
