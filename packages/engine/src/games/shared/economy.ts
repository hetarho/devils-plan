// Shared helpers of the economy match family, ported from games/matches/economy-shared.mjs (ARCH-7).
// The game state holds the RNG state instead of a closure, so it stays plain data.

import { botDueAt, botLevel, levelTable, scheduleBots } from '../../bots.ts';
import { createRng, type RngState } from '../../rng.ts';

// The table's bot pace for a stage. A seat with its own level is scaled from it by `botDueAt`.
export const botSchedule = levelTable({
  beginner: 6100,
  easy: 4500,
  normal: 3000,
  hard: 1800,
  expert: 1250,
});

export interface EconomySeat {
  id: string;
  name: string;
  botDifficulty: string | undefined;
  bot: boolean;
}

export interface EconomyResult {
  scores: Record<string, number>;
  messages: Record<string, string>;
}

export interface EconomyGame {
  rng: RngState;
  players: EconomySeat[];
  difficulty: string;
  botDifficulty: string;
  now: number;
  round: number;
  turn: number;
  phase?: string;
  dueAt?: number;
  botStart?: number;
  botAt?: number;
  result?: EconomyResult;
}

export interface EconomyOptions {
  players: readonly {
    id: string;
    name: string;
    bot?: boolean | undefined;
    botDifficulty?: string | undefined;
  }[];
  seed: number;
  difficulty: string;
  botDifficulty?: string | undefined;
  now: number;
}

export function makeGame({
  players,
  seed,
  difficulty,
  botDifficulty,
  now,
}: EconomyOptions): EconomyGame {
  return {
    rng: createRng(seed),
    players: players.map((player) => ({
      id: player.id,
      name: player.name,
      botDifficulty: player.botDifficulty,
      bot: Boolean(player.bot),
    })),
    difficulty,
    botDifficulty: botDifficulty ?? difficulty,
    now,
    round: 1,
    turn: 1,
  };
}

export function stage(game: EconomyGame, phase: string, now: number, duration = 45000): void {
  game.phase = phase;
  game.turn += 1;
  game.dueAt = now + duration;
  scheduleBots(game, now, botSchedule[botLevel(undefined, game.botDifficulty)]);
}

export interface Control {
  label: string;
  action: unknown;
  detail: unknown;
  tone: unknown;
}
export const control = (
  label: string,
  action?: unknown,
  detail?: unknown,
  tone?: unknown,
): Control => ({ label, action, detail, tone });

export interface Cell {
  text: unknown;
  detail: unknown;
  tone: unknown;
  action: unknown;
}
export const cell = (text: unknown, detail?: unknown, tone?: unknown, action?: unknown): Cell => ({
  text,
  detail,
  tone,
  action,
});

export interface Board {
  label: string;
  columns: number;
  cells: Cell[];
}
export const board = (label: string, columns: number, cells: Cell[]): Board => ({
  label,
  columns,
  cells,
});

export interface RankedRow {
  id: string;
  value: number;
}

/** Scores run 0–1 from the last to the first row; equal values all score 1. */
export function finish<Row extends RankedRow>(
  game: EconomyGame,
  ranked: readonly Row[],
  message: (row: Row) => string,
  now: number = game.dueAt ?? Number.NaN,
): void {
  const best = ranked[0]?.value ?? Number.NaN;
  const last = ranked.at(-1)?.value ?? Number.NaN;
  const distance = best - last;
  const scores = Object.fromEntries(
    ranked.map(({ id, value }) => [id, distance ? (value - last) / distance : 1]),
  );
  const messages = Object.fromEntries(ranked.map((row) => [row.id, message(row)]));
  stage(game, 'finished', now, 0);
  game.result = { scores, messages };
}

/** Runs each pending seat that is due, earliest first, and stops once an action moves the game on. */
export function advanceGroup(
  game: EconomyGame,
  now: number,
  isPending: (player: EconomySeat) => boolean,
  act: (game: EconomyGame, player: EconomySeat, at: number, bot: boolean) => void,
): void {
  const { phase, round, turn } = game;
  const deadline = (player: EconomySeat): number =>
    (player.bot ? botDueAt(game, player) : game.dueAt) ?? Number.NaN;
  for (const player of [...game.players].sort((a, b) => deadline(a) - deadline(b))) {
    if (!isPending(player)) continue;
    const at = deadline(player);
    if (now >= at) act(game, player, at, player.bot);
    if (game.phase !== phase || game.round !== round || game.turn !== turn) break;
  }
}

export function int(value: unknown, lo: number, hi: number): value is number {
  return Number.isInteger(value) && (value as number) >= lo && (value as number) <= hi;
}
