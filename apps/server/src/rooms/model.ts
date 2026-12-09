import type { BotLevel, GameLevel } from '@archive/engine';
import type { AiBot, BotChoice, RoomMode, RoomStage } from '@archive/contracts';

// A room as the server keeps it: plain JSON-serializable data, so a Store can write it as one row
// (ARCH-9). Later tasks add the running game's fields.

export interface RoomSettings {
  title: string;
  game?: string;
  games: string[];
  difficulty: GameLevel | 'random';
  rounds: number;
  capacity: number;
  startingPieces: number;
  botDifficulty?: BotLevel;
  /** An admin's AI choice for the practice computer seats (ADMIN-2). */
  botAi?: AiBot;
  /** The practice computer seats' own choices, in seat order (GAMES-11, ADMIN-2). */
  botSeats?: BotChoice[];
  /** Practice observe mode: the admin watches and computers hold every seat (ADMIN-7). */
  observe?: boolean;
  mode?: RoomMode;
  matchVariant?: string;
  /** The catalogue entry the game was started from, when the start named one (GAMES-23). */
  entry?: string;
}

export interface Player {
  id: string;
  name: string;
  slot: number;
  /** The seat token issued at join; bots have none (PLAY-13). */
  token?: string;
  /** The device the token is bound to (ARCH-8). */
  deviceId?: string;
  bot?: true;
  /** A bot seat's own level; absent follows the room default (GAMES-11). */
  botDifficulty?: BotLevel;
  /** A bot seat's AI choice, set by an admin; replaces its level (ADMIN-2). */
  botAi?: AiBot;
  pieces: number;
  pieceReserved: boolean;
  pieceBonus: number;
  piecesEarned: number;
  score: number;
  gameScores: number[];
  answer: unknown;
  feedback: unknown;
}

export interface Room {
  code: string;
  settings: RoomSettings;
  /** A room opened without a preset series: the host picks one game at a time (PLAY-3). */
  openLobby: boolean;
  stage: RoomStage;
  players: Player[];
  hostId: string;
  round: number;
  gameIndex: number;
  /** When the room last changed; it is removed `ROOM_LIMITS.idleMs` later. */
  updated: number;
  /**
   * Private: the answer words of this room's last five Hidden Word deals, oldest first (GAMES-22). Never in a
   * view. Absent on a room saved before it existed; the first start or restore seeds it once.
   */
  wordDeals?: string[][];
}
