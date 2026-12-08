// Exile races of the workbench matches (games/matches/workbench-pieces.mjs): every finisher is safe and the race
// stops once a single seat is still working (ARCH-7). Piece Puzzle, Symmetry Puzzle and the vault share it.

import { botLevel, levelTable, type LevelTable } from '../../bots.ts';
import { createRng, int, type RngState } from '../../rng.ts';
import type { Millis, SeatInfo } from '../../types.ts';
import { nextAfter, seatId, type LegacyResult } from './match.ts';

// Bot step time per seat level. GAMES-20: normal stands for an average rules-learned player (an estimate).
// The shared table serves the 신의 시험 challenger and the vault, which have no calibration target.
export const playerCourses = levelTable({
  beginner: 21700,
  easy: 16000,
  normal: 11000,
  hard: 7000,
  expert: 4850,
});

// The broadcast set no clock on the exile puzzles. This cap only keeps a room from stalling.
export const RACE_LIMIT = 15 * 60 * 1000;

export interface RaceSeat {
  id: string;
  name: string;
  bot: boolean;
  botDifficulty?: string | undefined;
  /** When this computer seat makes its next move. */
  next: number;
  message?: string | undefined;
  left?: boolean;
}

export interface RaceGame<Seat extends RaceSeat = RaceSeat> {
  players: Seat[];
  /** How many seats the race began with. */
  seats: number;
  phase: 'work' | 'finished';
  round: number;
  /** Seat ids in the order they finished. */
  order: string[];
  /** Seat ids that left, in the order they left. */
  gone: string[];
  dueAt: number;
  botDifficulty?: string | undefined;
  rng: RngState;
  result?: LegacyResult;
}

export interface RaceOptions {
  difficulty?: string;
  botDifficulty?: string;
  /** When the race closes, in milliseconds after it starts; `RACE_LIMIT` when absent. */
  limitMs?: number;
}

/** The seat as long as it has not left. */
export const seatOf = <Seat extends RaceSeat>(
  game: RaceGame<Seat>,
  id: string | null,
): Seat | undefined => game.players.find((player) => player.id === id && !player.left);

const seated = <Seat extends RaceSeat>(game: RaceGame<Seat>): Seat[] =>
  game.players.filter((player) => !player.left);

function raceSettled<Seat extends RaceSeat>(game: RaceGame<Seat>): boolean {
  const active = seated(game).length;
  return !active || game.order.length >= (game.seats > 1 ? active - 1 : 1);
}

/** Ranking: finish order, then unfinished seats by progress (seat order on ties), then seats that left. */
export function closeRace<Seat extends RaceSeat>(
  game: RaceGame<Seat>,
  progress: (seat: Seat) => number,
  timedOut = false,
): void {
  const waiting = seated(game)
    .filter(({ id }) => !game.order.includes(id))
    .map((player, seat) => ({ id: player.id, seat, value: progress(player) }))
    .sort((a, b) => b.value - a.value || a.seat - b.seat)
    .map(({ id }) => id);
  const ranking = [...game.order, ...waiting, ...game.gone.slice().reverse()];
  const span = Math.max(1, ranking.length - 1);
  const walkover = !timedOut && game.order.length === 0;
  game.phase = 'finished';
  game.result = {
    ranking,
    scores: Object.fromEntries(
      ranking.map((id, place) => [
        id,
        game.order.includes(id) ? 1 - (0.5 * place) / span : Number(walkover && !place),
      ]),
    ),
    messages: Object.fromEntries(
      ranking.map((id, place) => [
        id,
        game.order.includes(id)
          ? `${String(place + 1)}번째로 완성했어요.`
          : walkover && !place
            ? '다른 참가자가 떠나서 끝까지 남았어요.'
            : '마지막까지 완성하지 못했어요.',
      ]),
    ),
  };
}

export function finishSeat<Seat extends RaceSeat>(
  game: RaceGame<Seat>,
  player: Seat,
  progress: (seat: Seat) => number,
): void {
  game.order.push(player.id);
  player.message = `${String(game.order.length)}번째로 완성했어요.`;
  if (raceSettled(game)) closeRace(game, progress);
}

export function leaveRace<Seat extends RaceSeat>(
  game: RaceGame<Seat>,
  id: string,
  progress: (seat: Seat) => number,
): void {
  const player = seatOf(game, id);
  if (!player || game.result) return;
  player.left = true;
  game.gone.push(id);
  game.order = game.order.filter((entry) => entry !== id);
  if (raceSettled(game)) closeRace(game, progress);
}

/** The finish-order board every race screen shows. */
export function raceBoard<Seat extends RaceSeat>(
  game: RaceGame<Seat>,
  working: string,
): Record<string, unknown> {
  return {
    label: '완성 순서',
    columns: Math.min(game.players.length, 4),
    style: 'score-board',
    cells: game.players.map((player) => {
      const place = game.order.indexOf(player.id);
      return {
        text: player.name,
        detail: player.left
          ? '자리를 떠남'
          : place === -1
            ? working
            : `${String(place + 1)}번째 완성`,
        tone: place === -1 ? 'muted' : 'mint',
      };
    }),
  };
}

/** A race's seats, each with its first move time, and its clock. `prepare` makes one seat's own work. */
export function createRace<Extra extends object>(
  options: RaceOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
  prepare: () => Extra,
  courses: LevelTable<number> = playerCourses,
): RaceGame<RaceSeat & Extra> {
  const botDifficulty = options.botDifficulty ?? options.difficulty;
  return {
    players: seats.map(({ name, bot, botDifficulty: level }, index) => ({
      id: seatId(index),
      name,
      bot,
      botDifficulty: level,
      ...prepare(),
      next: now + courses[botLevel({ botDifficulty: level }, botDifficulty)],
    })),
    seats: seats.length,
    phase: 'work',
    round: 1,
    order: [],
    gone: [],
    dueAt: now + (options.limitMs ?? RACE_LIMIT),
    botDifficulty,
    rng: createRng(seed),
  };
}

/** Moves every computer seat whose time has come, earliest first, and closes the race at its cap. */
export function raceAdvance<Seat extends RaceSeat>(
  game: RaceGame<Seat>,
  now: Millis,
  botMove: (game: RaceGame<Seat>, player: Seat) => void,
  progress: (seat: Seat) => number,
  courses: LevelTable<number> = playerCourses,
): void {
  while (game.phase === 'work') {
    const player = seated(game)
      .filter((entry) => entry.bot && !game.order.includes(entry.id))
      .sort((a, b) => a.next - b.next)[0];
    if (player && player.next <= Math.min(now, game.dueAt)) {
      botMove(game, player);
      player.next += courses[botLevel(player, game.botDifficulty)] + int(game.rng, 0, 5000);
    } else {
      if (now >= game.dueAt) closeRace(game, progress, true);
      break;
    }
  }
}

/** When `advance` must run next: the cap or the next computer seat's move. */
export function raceDeadline<Seat extends RaceSeat>(
  game: RaceGame<Seat>,
  now: Millis,
): Millis | null {
  if (game.phase !== 'work') return null;
  return nextAfter(now, [
    game.dueAt,
    ...seated(game)
      .filter((seat) => seat.bot && !game.order.includes(seat.id))
      .map((seat) => seat.next),
  ]);
}
