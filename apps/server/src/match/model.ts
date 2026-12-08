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
