import {
  GAME_BY_ID,
  GAME_LEVEL_IDS,
  type GameLevel,
  GAMES,
  MAX_STARTING_PIECES,
  isBotLevel,
  seatLimit,
} from '@archive/engine';
import { ROOM_MODES, type RoomMode } from '@archive/contracts';
import { need } from './errors.ts';
import { ROOM_LIMITS } from './limits.ts';
import type { RoomSettings } from './model.ts';

// Room creation settings, ported from the legacy `roomSettings` and `matchSettings` (server.mjs)
// with their messages.

/** The round counts a preset series started through the older API may request. */
export const SERIES_ROUNDS: readonly number[] = Object.freeze([3, 5, 7]);
/** An open lobby admits as many players as the largest broadcast field (PLAY-3). */
export const LOBBY_CAPACITY = Math.max(...GAMES.map((game) => game.seats));

const hasControl = (text: string) => /\p{C}/u.test(text);
const isLevel = (value: unknown): value is GameLevel =>
  (GAME_LEVEL_IDS as readonly unknown[]).includes(value);
const isMode = (value: unknown): value is RoomMode =>
  (ROOM_MODES as readonly unknown[]).includes(value);

export type Body = Record<string, unknown>;

export function matchSettings(body: Body): Pick<RoomSettings, 'difficulty' | 'rounds'> {
  const { difficulty = 'normal', rounds = 5 } = body;
  need(difficulty === 'random' || isLevel(difficulty), 400, '난이도를 선택해 주세요.');
  need(
    typeof rounds === 'number' && SERIES_ROUNDS.includes(rounds),
    400,
    '라운드 수를 확인해 주세요.',
  );
  return { difficulty, rounds };
}

export function roomSettings(body: Body): RoomSettings {
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  need(
    title.length > 0 && title.length <= ROOM_LIMITS.titleMax && !hasControl(title),
    400,
    `방 이름을 1~${String(ROOM_LIMITS.titleMax)}자로 입력해 주세요.`,
  );
  const { capacity, startingPieces = 0, botDifficulty, mode } = body;
  need(mode === undefined || isMode(mode), 400, '모드를 선택해 주세요.');
  need(
    mode === undefined || (body.game === undefined && body.games === undefined),
    400,
    '모드 방에서는 대기실에서 게임을 골라 주세요.',
  );
  const games: unknown = body.games ?? (body.game === undefined ? [] : [body.game]);
  need(
    Array.isArray(games) &&
      games.length <= GAME_BY_ID.size &&
      new Set(games).size === games.length &&
      games.every((id) => typeof id === 'string' && GAME_BY_ID.has(id)),
    400,
    '게임을 확인해 주세요.',
  );
  const gameIds = games as string[];
  need(
    gameIds.length > 0 || (body.game === undefined && body.games === undefined),
    400,
    '게임을 하나 이상 선택해 주세요.',
  );
  const max = gameIds.length ? seatLimit(gameIds) : LOBBY_CAPACITY;
  need(
    capacity === undefined ||
      (typeof capacity === 'number' &&
        Number.isInteger(capacity) &&
        capacity >= 1 &&
        capacity <= max),
    400,
    `정원은 1~${String(max)}명으로 설정해 주세요.`,
  );
  need(
    typeof startingPieces === 'number' &&
      Number.isInteger(startingPieces) &&
      startingPieces >= 0 &&
      startingPieces <= MAX_STARTING_PIECES,
    400,
    `시작 피스는 0~${String(MAX_STARTING_PIECES)}개로 설정해 주세요.`,
  );
  need(botDifficulty === undefined || isBotLevel(botDifficulty), 400, '봇 난이도를 선택해 주세요.');
  const settings: RoomSettings = {
    title,
    games: gameIds,
    ...matchSettings(body),
    capacity: capacity ?? max,
    startingPieces,
  };
  if (gameIds[0] !== undefined) settings.game = gameIds[0];
  // A preset series keeps no room bot level unless it asks for one (GAMES-11 compatibility).
  if (botDifficulty !== undefined || !gameIds.length) {
    settings.botDifficulty = botDifficulty ?? 'normal';
  }
  if (mode !== undefined) settings.mode = mode;
  return settings;
}
