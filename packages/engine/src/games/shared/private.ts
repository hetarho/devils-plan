// Shared helpers of the private-hand match family, ported from games/matches/private-common.mjs (ARCH-7).

import { botLevel, levelTable, scheduleBots } from '../../bots.ts';
import { createRng, type RngState } from '../../rng.ts';

/** A cell of a board as the view sends it. */
export type ViewCell = Record<string, unknown>;
export interface ViewBoard {
  label: string;
  columns: number;
  cells: ViewCell[];
  style?: string | undefined;
  keep?: boolean;
}

export interface PrivateSeat {
  id: string;
  name: string;
  botDifficulty: string | undefined;
  bot: boolean;
  points: number;
  house?: boolean;
  left?: boolean;
}

export interface PrivateResult {
  scores: Record<string, number>;
  messages?: Record<string, string> | undefined;
}

export interface PrivateGame {
  seats: PrivateSeat[];
  rng: RngState;
  difficulty: string | undefined;
  botDifficulty: string | undefined;
  limit: number;
  phase: string;
  round: number;
  turn: number;
  dueAt?: number;
  botStart?: number;
  botAt?: number;
  result?: PrivateResult;
}

export interface PrivateOptions {
  players: readonly {
    id: string;
    name: string;
    bot?: boolean | undefined;
    botDifficulty?: string | undefined;
  }[];
  seed: number;
  difficulty?: string | undefined;
  botDifficulty?: string | undefined;
  rounds?: number | undefined;
}

export const engineGame = (
  { players, seed, difficulty, botDifficulty, rounds }: PrivateOptions,
  withHouse = false,
): PrivateGame => {
  const seats: PrivateSeat[] = players.map((player) => ({
    id: player.id,
    name: player.name,
    botDifficulty: player.botDifficulty,
    bot: !!player.bot,
    points: 0,
  }));
  if (seats.length === 1 && withHouse) {
    seats.push({
      id: 'house',
      name: '연습 상대',
      botDifficulty: undefined,
      bot: true,
      house: true,
      points: 0,
    });
  }
  return {
    seats,
    rng: createRng(seed),
    difficulty,
    botDifficulty,
    // Zero rounds means the default, as in the legacy module.
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
    limit: Math.max(1, Math.min(rounds || 3, 7)),
    phase: 'setup',
    round: 0,
    turn: 0,
  };
};

export function step(
  game: PrivateGame,
  phase: string,
  now: number,
  duration: number,
  botWait = 3000,
): void {
  game.phase = phase;
  game.turn += 1;
  game.dueAt = now + duration;
  scheduleBots(game, now, botWait);
}

// Room bot wait per level; each seat's own level scales it through botDueAt.
export const privateDelay = levelTable({
  beginner: 7050,
  easy: 5200,
  normal: 3300,
  hard: 1900,
  expert: 1300,
});
export const botDelay = (game: PrivateGame): number =>
  privateDelay[botLevel(undefined, game.botDifficulty)];
export const seatFor = (game: PrivateGame, id: string): PrivateSeat | undefined =>
  game.seats.find((seat) => seat.id === id && !seat.left);
export const seatName = (game: PrivateGame, id: string): string =>
  game.seats.find((seat) => seat.id === id)?.name ?? '';

export interface Control {
  label: string;
  action: unknown;
  tone: unknown;
  detail: unknown;
}
export const control = (
  label: string,
  action?: unknown,
  tone?: unknown,
  detail?: unknown,
): Control => ({ label, action, tone, detail });

export interface Group {
  label: string;
  controls: Control[];
}
export const group = (label: string, controls: Control[]): Group => ({ label, controls });

export interface Cell {
  text: string;
  detail?: string;
  tone?: string;
}
export interface Board {
  label: string;
  columns: number;
  cells: Cell[];
  style: unknown;
}
export const board = (label: string, columns: number, cells: Cell[], style?: unknown): Board => ({
  label,
  columns,
  cells,
  style,
});

export interface TextEntry {
  label: string;
  type: 'text';
  action: string;
  field: 'value';
  submitLabel: string;
  maxLength: number;
}
export function textEntry(
  label: string,
  action: string,
  submitLabel: string,
  maxLength = 20,
): TextEntry {
  return { label, type: 'text', action, field: 'value', submitLabel, maxLength };
}

export interface NumberEntry {
  label: string;
  type: 'number';
  action: string;
  field: 'value';
  submitLabel: string;
  min: number;
  max: number;
}
export function numberEntry(
  label: string,
  action: string,
  submitLabel: string,
  min: number,
  max: number,
): NumberEntry {
  return { label, type: 'number', action, field: 'value', submitLabel, min, max };
}

export function publicScores(game: PrivateGame, suffix = '점'): Board {
  return board(
    '참가자',
    Math.min(4, game.seats.length),
    game.seats.map((seat) => ({
      text: seat.name,
      detail: seat.left ? '자리 비움' : `${String(seat.points)}${suffix}`,
      tone: seat.left ? 'empty' : 'blue',
    })),
  );
}

export function finish(
  game: PrivateGame,
  scores: Record<string, number>,
  messages?: Record<string, string>,
): void {
  game.phase = 'finished';
  game.turn += 1;
  game.result = {
    scores: Object.fromEntries(
      game.seats
        .filter((seat) => !seat.house && !seat.left)
        .map((seat) => [seat.id, scores[seat.id] ?? 0]),
    ),
    messages,
  };
}

export function finishByPoints(game: PrivateGame): void {
  const entries = game.seats.filter((seat) => !seat.left);
  const points = entries.map((seat) => seat.points);
  const top = Math.max(...points);
  const bottom = Math.min(...points);
  finish(
    game,
    Object.fromEntries(
      entries.map((seat) => [
        seat.id,
        top === bottom ? Number(top > 0) : (seat.points - bottom) / (top - bottom),
      ]),
    ),
    Object.fromEntries(entries.map((seat) => [seat.id, `최종 ${String(seat.points)}점`])),
  );
}

export function finishOpponent(game: PrivateGame, departed: string): void {
  const seat = seatFor(game, departed);
  if (!seat) return;
  seat.left = true;
  finish(game, Object.fromEntries(game.seats.map((player) => [player.id, Number(!player.left)])));
}

export const validIndex = (value: unknown, length: number): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < length;

// ---- ranked finishes (games/matches/private-duels.mjs `settle` and `depart`) ----------------------------------------

export interface RankedSeat extends PrivateSeat {
  /** The order of leaving (1 = first to leave). */
  leftAt?: number;
}

/** A finish with a strict best-to-worst ranking, keyed by seat id. */
export interface RankedResult {
  scores: Record<string, number>;
  ranking: string[];
  messages?: Record<string, string>;
  pieces?: Record<string, number>;
}

export interface RankedGame extends PrivateGame {
  seats: RankedSeat[];
  result?: RankedResult;
  /** How many seats have left. */
  exits?: number;
}

/** Finish with a strict best-to-worst order. Seats that left go last, the latest leaver first among them. */
export function settle(
  game: RankedGame,
  order: readonly string[],
  score: (id: string) => number,
  messages?: Record<string, string>,
  pieces?: Record<string, number>,
): void {
  const seats = game.seats.filter((seat) => !seat.house);
  const stay = order.filter((id) => seats.some((seat) => seat.id === id && !seat.left));
  const gone = seats
    .filter((seat) => !stay.includes(seat.id))
    .sort((a, b) => (b.leftAt ?? 0) - (a.leftAt ?? 0));
  game.phase = 'finished';
  game.turn += 1;
  delete game.dueAt;
  game.result = {
    scores: Object.fromEntries([
      ...stay.map((id): [string, number] => [id, score(id)]),
      ...gone.map((seat): [string, number] => [seat.id, 0]),
    ]),
    ranking: [...stay, ...gone.map((seat) => seat.id)],
    ...(messages && { messages }),
    ...(pieces && { pieces }),
  };
}

/** Marks a seated player as gone, in leaving order; undefined when it is not seated or the match is over. */
export function depart(game: RankedGame, id: string): RankedSeat | undefined {
  const seat = game.seats.find((player) => player.id === id && !player.left);
  if (!seat || game.result) return undefined;
  seat.left = true;
  game.exits = (game.exits ?? 0) + 1;
  seat.leftAt = game.exits;
  return seat;
}
