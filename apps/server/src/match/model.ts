import type { AnyEngine, GameLevel } from '@archive/engine';
import type { Room } from '../rooms/index.ts';

// The running game a room carries, as plain data inside the room's one row (ARCH-9).

/** A finished match's outcome, by seat index: each seat's fraction of the game's points (0–1). */
export interface MatchResult {
  scores: readonly number[];
  /** Each seat's result line; a seat without one reads `경기 종료`. */
  messages?: readonly (string | null | undefined)[];
  /** The pieces each seat earned by the reference match's rules (GAMES-6). */
  pieces?: readonly number[];
}

export interface RoomMatch {
  id: string;
  gameId: string;
  /** The engine version the state was built by (ARCH-7). */
  version: number;
  difficulty: GameLevel;
  seed: number;
  /** Player IDs by seat index, fixed for the match so seat indexes never shift. */
  cast: string[];
  state: unknown;
  /** When the room's timer must advance the engine next, or null. */
  deadline: number | null;
  startedAt: number;
  result: MatchResult | null;
}

export type MatchRoom = Room & { match?: RoomMatch };

const isScore = (value: unknown) => typeof value === 'number' && Number.isFinite(value);

/**
 * The engine's settled result: its `result(state)` when it has one, else the state's `result` field,
 * the legacy engines' convention. Anything else means the match is still running.
 */
export function resultOf(engine: AnyEngine, state: unknown): MatchResult | null {
  const reader = (engine as { result?: (state: unknown) => unknown }).result;
  const value: unknown = reader
    ? reader(state)
    : (state as { result?: unknown } | null | undefined)?.result;
  if (typeof value !== 'object' || value === null) return null;
  const { scores } = value as { scores?: unknown };
  if (!Array.isArray(scores) || !scores.every(isScore)) return null;
  return value as MatchResult;
}

/**
 * The running match's own points by seat index, for the standings beside the table (PLAY-10): the engine's
 * `points(state)` when it keeps running points. A game without them, or a reading that is not one finite number
 * per seat, gives null and the standings keep the room's score.
 */
export function pointsOf(
  engine: AnyEngine,
  state: unknown,
  seats: number,
): readonly number[] | null {
  const reader = (engine as { points?: (state: unknown) => unknown }).points;
  const value: unknown = reader?.(state);
  if (!Array.isArray(value) || value.length !== seats || !value.every(isScore)) return null;
  return value as number[];
}

/** The game whose deals a room remembers (GAMES-22). */
export const WORD_GAME = 'word-compass';
/** How many earlier deals stay excluded from the next one. */
export const WORD_WINDOW = 5;
/** Words in one deal: six envelopes of five. */
const WORD_DEAL_SIZE = 30;

/** The 30 words a Hidden Word state dealt, or null for another game or a state without a whole deal. */
export function dealtWords(gameId: string, state: unknown): string[] | null {
  if (gameId !== WORD_GAME || typeof state !== 'object' || state === null) return null;
  const { envelopes } = state as { envelopes?: unknown };
  if (!Array.isArray(envelopes)) return null;
  const words = (envelopes as unknown[]).flatMap((envelope) =>
    Array.isArray(envelope) ? (envelope as unknown[]) : [],
  );
  return words.length === WORD_DEAL_SIZE && words.every((word) => typeof word === 'string')
    ? words
    : null;
}

/**
 * The room's remembered deals. A room saved before the history existed has none: it takes the deal of the Hidden
 * Word game it currently holds, if any, and otherwise starts empty. Pure; callers store the result.
 */
export function wordDealsOf(room: MatchRoom): string[][] {
  if (room.wordDeals) return room.wordDeals;
  const deal = room.match && dealtWords(room.match.gameId, room.match.state);
  return deal ? [deal] : [];
}

/** The history after one more accepted deal, keeping the last `WORD_WINDOW`. */
export const withWordDeal = (deals: readonly string[][], deal: readonly string[]): string[][] =>
  [...deals, [...deal]].slice(-WORD_WINDOW);
