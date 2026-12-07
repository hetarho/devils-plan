import { z } from 'zod';

// The views of the two observation quizzes, Cube Count and Flags Around the World
// (packages/engine/src/games/shared/observation.ts): the seats' standings and the puzzle of the round.

export const stage = z.enum(['question', 'countdown', 'reveal', 'finished']);

/** The moves a seat sends: answer, keep a draft (flags), reveal early or move on (host). */
export const requestAction = z.discriminatedUnion('request', [
  z.object({
    request: z.literal('answer'),
    value: z.union([z.int(), z.array(z.string())]),
    round: z.int().optional(),
  }),
  z.object({ request: z.literal('draft'), value: z.array(z.string()), round: z.int().optional() }),
  z.object({ request: z.literal('reveal'), round: z.int().optional() }),
  z.object({ request: z.literal('next'), round: z.int().optional() }),
]);

const feedback = z.object({ points: z.number(), message: z.string(), hits: z.int().optional() });

const seat = z.looseObject({
  id: z.string(),
  name: z.string(),
  slot: z.int().positive(),
  bot: z.boolean(),
  score: z.number(),
  gameScores: z.array(z.number()),
  playing: z.boolean(),
  botDifficulty: z.string().nullable().optional(),
  pieces: z.int(),
  pieceReserved: z.boolean(),
  pieceBonus: z.number(),
  piecesEarned: z.int(),
  totalScore: z.number(),
  submitted: z.boolean(),
  /** Cube Count: the place the seat solved the board in. */
  solveRank: z.int().positive().nullable().optional(),
  /** Flags: the hits so far, in the round and in the tiebreak. */
  flagHits: z.int().optional(),
  flagRoundHits: z.int().optional(),
  flagTieHits: z.int().optional(),
});

const tile = z.looseObject({
  text: z.string(),
  tone: z.string(),
  action: z.string().optional(),
  image: z.string().optional(),
  result: z.enum(['matched', 'missed', 'wrong']).optional(),
});
const grid = z.object({ columns: z.int().positive(), cells: z.array(tile), label: z.string() });

const option = z.object({ value: z.string(), label: z.string(), detail: z.string() });
const input = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('number'), min: z.int(), max: z.int() }),
  z.object({
    mode: z.literal('pick'),
    options: z.array(option),
    min: z.int(),
    max: z.int(),
    ordered: z.boolean(),
    embedded: z.boolean(),
  }),
]);

/** The puzzle payload the room view carries; each game's `view` narrows it. */
export const puzzleView = z.object({
  prompt: z.string(),
  input,
  notes: z.array(z.string()),
  grids: z.array(grid),
  memory: z.array(
    z.object({ duration: z.int(), notes: z.array(z.string()), grids: z.array(grid) }),
  ),
  /** Cube Count: the layers of the assembly, and its total once the round is over. */
  board: z.array(z.array(z.int())).optional(),
  answer: z.int().optional(),
  /** Flags: how the board is shown, how long it stays open and the draft kept so far. */
  phase: z.enum(['observe', 'choose', 'result']).optional(),
  answerWindow: z.int().optional(),
  draft: z.array(z.string()).optional(),
});

/** The view of one observation game as the room sends it. */
export const observationView = z.object({
  stage,
  round: z.int().min(0),
  roundLimit: z.int().positive(),
  nextAt: z.number().optional(),
  answerUntil: z.number().optional(),
  gameId: z.enum(['cube-count', 'flag-memory']),
  gameDifficulty: z.string(),
  startedAt: z.number(),
  playing: z.boolean(),
  lockedUntil: z.number().optional(),
  submitted: z.boolean(),
  choice: z.union([z.int(), z.array(z.string())]).nullable(),
  flagTiebreak: z.enum(['playing', 'watching']).optional(),
  players: z.array(seat),
  puzzle: puzzleView,
  feedback: feedback.nullable(),
});
