import type { TournamentState } from '@archive/engine';
import type { MatchRoom } from '../match/index.ts';

// What the three room modes keep on a room, as plain data beside the running game (ARCH-9).

export type ModeRoom = MatchRoom & {
  /** Practice computers the room seated for the chosen game; they leave when the player returns (PLAY-7). */
  practiceBots?: string[];
  tournament?: TournamentState;
  /** Players who left a match in play; they leave the tournament when the match is settled. */
  tournamentLeft?: string[];
  /** When a person holding the alliance token loses the choice to the default. */
  tokenDueAt?: number;
  /** The last settled stage, shown with the tournament (PLAY-7). */
  lastResult?: unknown;
};

export const modeRoom = (room: unknown): ModeRoom => room as ModeRoom;
