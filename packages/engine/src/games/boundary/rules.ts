// Wall Go rules (GAMES-14): the end of a board, the rematch, a turn's phases, the bot's time-out play, leaving a
// seat and the first state of a game.

import { createRng, shuffle } from '../../rng.ts';
import type { Millis, SeatInfo } from '../../types.ts';
import { seatId } from '../shared/match.ts';
import { required } from '../shared/required.ts';
import {
  actor,
  borders,
  byId,
  choices,
  isClassic,
  layClassic,
  layDuel,
  orderByArea,
  playing,
  schedule,
  seatOf,
  setupKinds,
  SOLO_TURNS,
  TOTAL,
  territoryNow,
  type Kind,
  type Standing,
  type TerritoryMap,
  type WallAction,
  type WallOptions,
  type WallSeat,
  type WallState,
} from './board.ts';
import { automated } from './bot.ts';

function finish(game: WallState, ranked: Standing[]): void {
  const watcher = game.seats.find((seat) => seat.id === game.survivor && !seat.left);
  const ranking = [
    ...(watcher ? [watcher.id] : []),
    ...ranked.map((entry) => entry.id),
    ...game.departed.slice().reverse(),
  ];
  const trio = game.seats.length === 3 && !isClassic(game);
  const stayed = (id: string): boolean => !game.departed.includes(id);
  const first = required(ranked[0], 'first place');
  const winners = trio
    ? ranking.slice(0, 2).filter(stayed)
    : ranked.filter((entry) => orderByArea(first, entry) === 0).map((entry) => entry.id);
  if (trio) game.survivor ??= winners[0];
  game.result = {
    winners,
    ranking,
    scores: ranking.map(
      (id) =>
        (id === game.firstResult?.id ? game.firstResult : byId(ranked, id)) ?? {
          id,
          points: 0,
          biggest: 0,
          left: true,
        },
    ),
    // a legend game pays no pieces (GAMES-23)
    pieces: Object.fromEntries(
      game.seats.length > 1 && !isClassic(game) ? winners.map((id) => [id, 1]) : [],
    ),
  };
  game.phase = 'finished';
  game.plan = null;
  game.turn += 1;
  game.dueAt = null;
}

function startRematch(game: WallState, ranked: Standing[], now: Millis): void {
  const [first, ...challengers] = ranked;
  const [a, b] = challengers.map((result) => seatOf(game, result.id));
  game.round = 2;
  game.survivor = required(first, 'first place').id;
  game.firstResult = first;
  game.standings = ranked;
  // The settled first-round board, kept so each screen can show whose land was whose before the one-on-one is laid out.
  game.closing = { walls: [...game.walls], pieces: game.pieces.map((piece) => ({ ...piece })) };
  layDuel(game, required(a, 'challenger'), required(b, 'challenger'));
  game.turns = 0;
  game.index = 0;
  game.moved = null;
  game.plan = null;
  game.skipped = [];
  game.phase = 'setup';
  game.turn += 1;
  schedule(game, now);
}

function settle(game: WallState, map: TerritoryMap, now: Millis): void {
  const lead = (entry: Standing): number => game.setup.indexOf(entry.id);
  const ranked = [...map.entries].sort((a, b) => orderByArea(a, b) || lead(a) - lead(b));
  if (!isClassic(game) && game.round === 1 && game.seats.length === 3 && ranked.length === 3) {
    startRematch(game, ranked, now);
  } else finish(game, ranked);
}

function proceed(game: WallState, now: Millis, from: number): void {
  const map = territoryNow(game);
  game.plan = null;
  if (
    (!map.contested && map.entries.length > 1) ||
    (game.seats.length === 1 && game.turns >= SOLO_TURNS)
  ) {
    settle(game, map, now);
    return;
  }
  game.skipped = [];
  for (let step = 0; step < game.seats.length; step += 1) {
    const index = (from + step) % game.seats.length;
    const seat = required(game.seats[index], 'seat');
    if (!playing(game, seat)) continue;
    if (choices(game, seat, new Set(game.walls), game.pieces).length) {
      game.index = index;
      game.phase = 'move';
      game.moved = null;
      game.turn += 1;
      schedule(game, now);
      return;
    }
    game.skipped.push(seat.id);
  }
  settle(game, map, now);
}

function advanceSetup(game: WallState, now: Millis): void {
  game.index += 1;
  if (game.index < game.setup.length) {
    game.turn += 1;
    schedule(game, now);
    return;
  }
  proceed(
    game,
    now,
    game.seats.findIndex((seat) => seat.id === game.setup[0]),
  );
}

/** Plays one move; returns true, or a refusal reason (an empty one for the generic refusal). */
export function play(
  game: WallState,
  id: string,
  move: WallAction | null,
  now: Millis,
): true | string {
  if (game.phase === 'finished' || !move || typeof move !== 'object') return '';
  const seat = actor(game);
  if (seat.id !== id || seat.left) return '내 차례가 되면 말을 움직일 수 있어요.';
  if (game.phase === 'setup' && move.action === 'setup') {
    const allowed = setupKinds(game);
    const kind = (move.kind ?? allowed[0]) as Kind;
    const cell = move.cell;
    if (
      !allowed.includes(kind) ||
      typeof cell !== 'number' ||
      !Number.isInteger(cell) ||
      cell < 0 ||
      cell >= TOTAL ||
      game.pieces.some((piece) => piece.cell === cell)
    ) {
      return '놓을 말과 비어 있는 칸을 골라 주세요.';
    }
    game.pieces.push({ id, color: seat.color, kind, cell });
    advanceSetup(game, now);
    return true;
  }
  if (game.phase === 'move' && move.action === 'move') {
    const option = choices(game, seat, new Set(game.walls), game.pieces).find(
      (path) =>
        path.from === move.from &&
        path.to === move.to &&
        (path.break ?? null) === ((move.break as string | null | undefined) ?? null),
    );
    if (!option) return '고른 말로 이동할 수 있는 칸을 선택해 주세요.';
    if (option.break) {
      game.walls = game.walls.filter((wall) => wall !== option.break);
      seat.breaker = false;
    }
    required(
      game.pieces.find((piece) => piece.cell === option.from),
      'moving pawn',
    ).cell = option.to;
    game.moved = option.to;
    game.phase = 'wall';
    game.turn += 1;
    schedule(game, now, true);
    return true;
  }
  if (game.phase === 'wall' && move.action === 'wall') {
    const option = borders(new Set(game.walls), required(game.moved, 'moved pawn')).find(
      (link) => link.edge === move.edge,
    );
    if (!option) return '이동한 칸에 맞닿은 빈 변에 벽을 놓아 주세요.';
    game.walls.push(option.edge);
    game.turns += 1;
    proceed(game, now, game.index + 1);
    return true;
  }
  return '';
}

export function advanceBoard(game: WallState, now: Millis): void {
  while (game.dueAt !== null && now >= game.dueAt) {
    const seat = actor(game);
    const at = game.dueAt;
    if (!playing(game, seat)) {
      if (game.phase === 'setup') advanceSetup(game, at);
      else proceed(game, at, game.index + 1);
    } else if (play(game, seat.id, automated(game, seat), at) !== true) {
      proceed(game, at, game.index + 1);
    }
  }
}

export function leaveBoard(game: WallState, id: string, now: Millis): void {
  const seat = game.seats.find((player) => player.id === id);
  if (!seat || seat.left || game.phase === 'finished') return;
  const acting = actor(game) === seat;
  seat.left = true;
  game.departed.push(id);
  game.pieces = game.pieces.filter((piece) => piece.id !== id);
  const map = territoryNow(game);
  if (map.entries.length <= 1) finish(game, map.entries);
  else if (!acting) return;
  else if (game.phase === 'setup') advanceSetup(game, now);
  else proceed(game, now, game.index + 1);
}

export function create(
  options: WallOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): WallState {
  const rng = createRng(seed);
  const players = infos.map((info, index) => ({ ...info, id: seatId(index) }));
  const seats = shuffle(rng, players).map(
    ({ id, name, bot, botDifficulty, ai }, color): WallSeat => ({
      id,
      name,
      color,
      bot,
      ...(botDifficulty !== undefined && { botDifficulty }),
      ...(ai && { ai: true as const }),
      breaker: true,
      left: false,
    }),
  );
  const classic = (options.variant ?? options.matchVariant) === 'classic';
  const game: WallState = {
    rng,
    difficulty: options.botDifficulty ?? options.difficulty ?? 'normal',
    seats,
    walls: [],
    pieces: [],
    phase: 'setup',
    index: 0,
    turn: 1,
    turns: 0,
    moved: null,
    result: null,
    round: 1,
    duel: false,
    skipped: [],
    departed: [],
    standings: null,
    plan: null,
    setup: [...seats, ...seats.slice().reverse()].map((seat) => seat.id),
    dueAt: null,
    ...(classic && { variant: 'classic' as const }),
  };
  if (classic) layClassic(game);
  else if (seats.length === 2) {
    layDuel(game, required(seats[0], 'seat'), required(seats[1], 'seat'));
  }
  schedule(game, now);
  return game;
}
