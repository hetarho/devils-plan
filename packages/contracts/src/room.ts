import {
  BOT_LEVEL_IDS,
  type BotLevel,
  GAME_LEVEL_IDS,
  GOMOKU_ID,
  HEAVY_ID,
  ROULETTE_ID,
  WALL_ID,
} from '@archive/engine/display';
import { z } from 'zod';
import { GAME_VIEWS } from './games/index.ts';
import { matchViewSchema } from './match-view.ts';

// The room as one viewer sees it, the shape of the legacy `roomState` (server.mjs). The server sends
// it whole after every change (ARCH-8). Keys the legacy view leaves undefined are optional here.

export const roomCodeSchema = z.string().regex(/^\d{6}$/);
/** A player ID typed on the entry screen: 1–16 characters without control characters (ARCH-8). */
export const playerNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(16)
  .regex(/^[^\p{C}]*$/u);
export const roomTitleSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[^\p{C}]*$/u);
/** The per-seat token issued at join (PLAY-13). */
export const seatTokenSchema = z.string().regex(/^[a-f0-9]{48}$/);

export const ROOM_MODES = ['casual', 'tournament', 'practice'] as const;
export const roomModeSchema = z.enum(ROOM_MODES);
export type RoomMode = z.infer<typeof roomModeSchema>;
/** A game step as the room view always shows it (GAMES-21). */
export const gameStepSchema = z.enum(GAME_LEVEL_IDS);
/** A requested game level: a step, or an older name an app build or API caller from before still sends (PLAY-14). */
export const gameLevelSchema = z.enum([...GAME_LEVEL_IDS, 'easy', 'normal', 'hard']);
export const botLevelSchema = z.enum(BOT_LEVEL_IDS as readonly [BotLevel, ...BotLevel[]]);

/**
 * AI computer players, in menu order; Perplexity Decider is the recommended first choice (ADMIN-2). `api` names how the
 * model is asked: a chat model through chat completions, a decision model through the decision API (ADMIN-3).
 */
export const AI_BOTS = Object.freeze([
  {
    id: 'ai-pplx',
    label: 'AI · Perplexity Decider',
    model: 'perplexity/pplx-decider-v1.2',
    api: 'decision',
  },
  { id: 'ai-jev', label: 'AI · Jev 1.14', model: 'typesafe/jev-1.14', api: 'decision' },
  {
    id: 'ai-deepseek',
    label: 'AI · DeepSeek V4.1 Flash',
    model: 'deepseek/deepseek-v4.1-flash-1017',
    api: 'chat',
  },
  { id: 'ai-qwen', label: 'AI · Qwen4 35B', model: 'qwen/qwen4-35b-a3b', api: 'chat' },
  { id: 'ai-liquid', label: 'AI · Liquid d1.3-ultra', model: 'liquid/d1.3-ultra', api: 'decision' },
] as const);
export const aiBotSchema = z.enum(['ai-qwen', 'ai-deepseek', 'ai-jev', 'ai-pplx', 'ai-liquid']);
export type AiBot = z.infer<typeof aiBotSchema>;
export const isAiBot = (value: unknown): value is AiBot => aiBotSchema.safeParse(value).success;
/** One computer seat's choice: a bot level or an AI player (GAMES-11, ADMIN-2). */
export const botChoiceSchema = z.union([botLevelSchema, aiBotSchema]);
export type BotChoice = z.infer<typeof botChoiceSchema>;
/** The games that accept an AI seat (ADMIN-2). */
export const AI_GAMES = ['boundary'] as const;
export const roomStageSchema = z.enum([
  'lobby',
  'question',
  'countdown',
  'reveal',
  'finished',
  'interlude',
]);
export type RoomStage = z.infer<typeof roomStageSchema>;

export const roomSettingsSchema = z.looseObject({
  title: z.string(),
  game: z.string().optional(),
  games: z.array(z.string()),
  difficulty: z.string(),
  rounds: z.int().nonnegative(),
  capacity: z.int().min(1).max(16),
  startingPieces: z.int().min(0).max(10),
  botDifficulty: botLevelSchema.optional(),
  /** Practice fill only (ADMIN-2). */
  botAi: aiBotSchema.optional(),
  /** Practice computer seats' own choices, in seat order (GAMES-11, ADMIN-2). */
  botSeats: z.array(botChoiceSchema).max(15).optional(),
  /** Practice observe mode: computers hold every seat and the admin watches (ADMIN-7). */
  observe: z.boolean().optional(),
  mode: roomModeSchema.optional(),
  matchVariant: z.string().optional(),
  /** The catalogue entry the game was started from, when the start named one (GAMES-23). */
  entry: z.string().optional(),
  stakes: z.unknown().optional(),
});
export type RoomSettings = z.infer<typeof roomSettingsSchema>;

export const playerViewSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  slot: z.int().min(1).max(16),
  bot: z.boolean(),
  /** A bot seat's own level; null follows the room default (GAMES-11). */
  botDifficulty: botLevelSchema.nullable().optional(),
  /** A bot seat's AI choice, replacing its level (ADMIN-2). */
  botAi: aiBotSchema.optional(),
  playing: z.boolean(),
  score: z.number(),
  gameScores: z.array(z.number()),
  totalScore: z.number(),
  submitted: z.boolean(),
  pieces: z.int().nonnegative(),
  pieceReserved: z.boolean(),
  pieceBonus: z.number(),
  piecesEarned: z.number(),
  solveRank: z.int().positive().nullable().optional(),
  flagHits: z.number().optional(),
  flagRoundHits: z.number().optional(),
  flagTieHits: z.number().optional(),
  /** The running match's own points, in the game's units, while a game that keeps them is played (PLAY-10). */
  matchPoints: z.number().optional(),
});
export type PlayerView = z.infer<typeof playerViewSchema>;

export const feedbackSchema = z.looseObject({
  points: z.number(),
  message: z.string(),
  hits: z.number().optional(),
});

/** The quiz puzzle of Cube Count and Flags Around the World. */
export const puzzleViewSchema = z.looseObject({
  prompt: z.string(),
  input: z.looseObject({ mode: z.string() }),
  phase: z.string().optional(),
  answer: z.unknown().optional(),
});

export const tournamentViewSchema = z.looseObject({
  size: z.int().positive(),
  day: z.int().positive(),
  phase: z.string(),
  lastDay: z.boolean(),
  alive: z.array(z.string()),
  living: z.array(z.string()),
  prison: z.array(z.string()),
  exile: z.array(z.string()),
  finalists: z.array(z.string()),
  out: z.array(z.object({ id: z.string(), day: z.int(), stage: z.string() })),
  standings: z.array(z.string()),
  exileOpen: z.boolean(),
  trialPassed: z.boolean(),
  champion: z.string().nullable(),
  token: z.unknown(),
  stage: z
    .looseObject({ kind: z.string(), gameId: z.string(), participants: z.array(z.string()) })
    .nullable()
    .optional(),
  log: z.array(z.unknown()),
  finalWins: z.record(z.string(), z.number()),
  canTryTrial: z.boolean(),
  tokenDueAt: z.number().optional(),
  lastResult: z.unknown().optional(),
});

/** The room view field that carries a game's own payload, checked by games/<id>.ts. */
export function payloadKey(
  gameId: string,
): 'heavy' | 'wall' | 'gomoku' | 'roulette' | 'puzzle' | 'match' {
  if (gameId === HEAVY_ID) return 'heavy';
  if (gameId === WALL_ID) return 'wall';
  if (gameId === GOMOKU_ID) return 'gomoku';
  if (gameId === ROULETTE_ID) return 'roulette';
  if (gameId === 'cube-count' || gameId === 'flag-memory') return 'puzzle';
  return 'match';
}

export const roomViewSchema = z
  .looseObject({
    code: roomCodeSchema,
    openLobby: z.boolean(),
    mode: z.enum([...ROOM_MODES, 'series']),
    stage: roomStageSchema,
    settings: roomSettingsSchema,
    hostId: z.string(),
    selfId: z.string(),
    playing: z.boolean(),
    players: z.array(playerViewSchema),
    serverTime: z.number(),
    round: z.int().nonnegative(),
    roundLimit: z.int().nonnegative().optional(),
    gameIndex: z.int().nonnegative(),
    gameId: z.string().optional(),
    gameDifficulty: gameStepSchema.optional(),
    matchId: z.string().optional(),
    startedAt: z.number().optional(),
    nextAt: z.number().optional(),
    answerUntil: z.number().optional(),
    lockedUntil: z.number().optional(),
    pieceTarget: z.int().nonnegative().nullable(),
    submitted: z.boolean(),
    choice: z.unknown(),
    flagTiebreak: z.enum(['playing', 'watching']).optional(),
    feedback: feedbackSchema.nullable(),
    tournament: tournamentViewSchema.optional(),
    puzzle: puzzleViewSchema.optional(),
    match: matchViewSchema.optional(),
    heavy: z.unknown().optional(),
    wall: z.unknown().optional(),
    gomoku: z.unknown().optional(),
    roulette: z.unknown().optional(),
  })
  .superRefine((view, context) => {
    if (view.gameId === undefined) return;
    const schema = GAME_VIEWS[view.gameId];
    if (!schema) {
      context.addIssue({ code: 'custom', path: ['gameId'], message: 'unknown catalogue game' });
      return;
    }
    const key = payloadKey(view.gameId);
    for (const issue of schema.safeParse(view[key]).error?.issues ?? []) {
      context.addIssue({ ...issue, path: [key, ...issue.path] });
    }
  });
export type RoomView = z.infer<typeof roomViewSchema>;

// HTTP: the room list and room creation stay on `/api/rooms` (ARCH-8).

/** One row of `GET /api/rooms`: title, occupancy and whether admission is open (PLAY-3). */
export const roomSummarySchema = z.looseObject({
  code: roomCodeSchema,
  title: z.string(),
  stage: roomStageSchema,
  players: z.int().nonnegative(),
  capacity: z.int().min(1).max(16),
  mode: roomModeSchema.optional(),
});
export const roomListSchema = z.array(roomSummarySchema);
export type RoomSummary = z.infer<typeof roomSummarySchema>;

/** `POST /api/rooms`. `game`, `games` and `rounds` serve only the older series API. */
export const createRoomRequestSchema = z.object({
  title: roomTitleSchema,
  name: playerNameSchema,
  mode: roomModeSchema.optional(),
  capacity: z.int().min(1).max(16).optional(),
  startingPieces: z.int().min(0).max(10).optional(),
  botDifficulty: botLevelSchema.optional(),
  difficulty: z.string().optional(),
  rounds: z.int().positive().optional(),
  game: z.string().optional(),
  games: z.array(z.string()).optional(),
});
export type CreateRoomRequest = z.infer<typeof createRoomRequestSchema>;

/** The creator's seat token and room; the app then says `hello` with `resume` on the socket. */
export const createRoomResponseSchema = z.object({
  token: seatTokenSchema,
  state: roomViewSchema,
});

/** The body of an HTTP error. */
export const errorBodySchema = z.object({ message: z.string(), code: z.string().optional() });
