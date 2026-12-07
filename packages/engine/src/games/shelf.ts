// Heavy 13 (GAMES-15): three shared stands, private rock and colour inventories, a committed rock and chip per seat each round.
// Ported from games/heavy-table.mjs (ARCH-13). State is plain data, the RNG state included: the placement queue is a
// list of seat ids, not seat objects.

import { atMost, botDueAt, botLevel, levelTable, scheduleBots } from '../bots.ts';
import { int as drawInt, pick, shuffle, createRng, type RngState } from '../rng.ts';
import { range, sum } from '../toolkit.ts';
import type { GameEngine, Millis, Seat, SeatInfo, Step } from '../types.ts';
import { cloneState, nextAfter, resultBySeat, seatId, UNAVAILABLE } from './shared/match.ts';
import { required } from './shared/required.ts';

export const ENGINE_VERSION = 1;

const TINT_COUNT = 3;
const WILD = 3;
const CAPACITY = 13;
const FIRST_PRIZE = 4;
const SELECT_TIME = 180000;
const REVEAL_TIME = 2600;
const PLACE_TIME = 65000;

const BOT_TIMES = levelTable({ beginner: 1550, easy: 1150, normal: 920, hard: 650, expert: 450 });
// How much a bot fears a rival toppling the stand it picks, and the most random weight it adds to a choice. Expert fears
// nothing: against the reference table the fear cost expert its place above hard (GAMES-20 calibration, T096).
const DANGER_WEIGHT = levelTable({ beginner: 0, easy: 0, normal: 1, hard: 2, expert: 0 });
const JITTER = levelTable({ beginner: 2, easy: 2, normal: 2, hard: 1, expert: 0 });
// The share of choices a bot makes the simple way, a random rock with a random plain chip, instead of reading the stands.
// Beginner and easy always choose this way; normal does on most choices (GAMES-20 calibration, T096).
const SIMPLE_SHARE = levelTable({ beginner: 1, easy: 1, normal: 0.8, hard: 0, expert: 0 });

type Phase = 'select' | 'reveal' | 'place' | 'finished';

export interface Choice {
  weight: number;
  tint: number;
}

export interface ShelfSeat {
  id: string;
  name: string;
  botDifficulty?: SeatInfo['botDifficulty'];
  bot: boolean;
  choice: Choice | null;
  passed: boolean;
  penalty: number;
  latestPenalty: number;
  departed: boolean;
  /** The rock weights not yet spent in this set. */
  cards: number[];
  /** The colour chips left, by colour; the last colour is the rainbow chip. */
  chips: number[];
}

export interface Placed {
  id: string;
  weight: number;
  tint: number;
  stack: number;
  round: number;
  penalty: number;
}

export interface ShelfResult {
  winners: string[];
  ranking: string[];
  scores: Record<string, number>;
  pieces: Record<string, number>;
}

export interface ShelfState {
  seats: ShelfSeat[];
  rng: RngState;
  phase: Phase;
  turn: number;
  round: number;
  limit: number;
  botDifficulty?: string | undefined;
  stacks: number[][];
  /** The seat ids still to place, the one on turn first. */
  queue: string[];
  first: string;
  nextFirst: string;
  placed: Placed[];
  strikes: number;
  leavers: string[];
  result: ShelfResult | null;
  /** The deadline of the current step; it stays as it was once the match is finished. */
  dueAt: number;
  botStart?: number;
  botAt?: number;
}

/** What a seat sends. The server validates it against the contract; the engine refuses anything unclear. */
export interface ShelfAction {
  action?: unknown;
  weight?: unknown;
  tint?: unknown;
  stack?: unknown;
}

export interface ShelfOptions {
  difficulty?: string;
  botDifficulty?: string;
  /** The seat index holding the first-player marker in round one; seat 0 by default. */
  first?: number;
}

export interface ShelfView {
  phase: Phase;
  turn: number;
  round: number;
  limit: number;
  stacks: number[][];
  placed: Placed[];
  result: ShelfResult | null;
  dueAt: number | null;
  firstId: string;
  seats: {
    id: string;
    name: string;
    bot: boolean;
    penalty: number;
    passed: boolean;
    departed: boolean;
    locked: boolean;
    chip?: number;
    choice?: Choice;
  }[];
  activeId: string | null;
  forced: boolean;
  order: string[];
  inventory?: { chips: number[]; cards: number[] };
}

export interface ShelfRoomResult {
  scores: number[];
  messages: (string | null)[];
}

const resetInventory = (seat: ShelfSeat): void => {
  seat.cards = range(7);
  seat.chips = [2, 2, 2, 1];
};

const seatOf = (game: ShelfState, id: string | undefined): ShelfSeat | undefined =>
  game.seats.find((row) => row.id === id);
const seatAt = (game: ShelfState, id: string): ShelfSeat => required(seatOf(game, id), 'seat');
const choiceOf = (seat: ShelfSeat): Choice => required(seat.choice ?? undefined, 'choice');
const queued = (game: ShelfState): ShelfSeat[] => game.queue.map((id) => seatAt(game, id));

function create(
  options: ShelfOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): ShelfState {
  const rng = createRng(seed);
  const players = infos.map((info, index) => ({ ...info, id: seatId(index) }));
  const seats = shuffle(rng, players).map(({ id, name, bot, botDifficulty }): ShelfSeat => ({
    id,
    name,
    ...(botDifficulty !== undefined && { botDifficulty }),
    bot,
    choice: null,
    passed: false,
    penalty: 0,
    latestPenalty: 0,
    departed: false,
    cards: [],
    chips: [],
  }));
  for (const seat of seats) resetInventory(seat);
  const named = options.first === undefined ? undefined : seatId(options.first);
  const first = (seats.find((seat) => seat.id === named) ?? required(seats[0], 'first seat')).id;
  const game: ShelfState = {
    seats,
    rng,
    phase: 'select',
    turn: 1,
    round: 1,
    limit: 14,
    botDifficulty: options.botDifficulty,
    stacks: [[], [], []],
    queue: [],
    first,
    nextFirst: first,
    placed: [],
    strikes: 0,
    leavers: [],
    result: null,
    dueAt: now,
  };
  schedule(game, now);
  return game;
}

function schedule(game: ShelfState, now: number): void {
  const wait =
    game.phase === 'select' ? SELECT_TIME : game.phase === 'reveal' ? REVEAL_TIME : PLACE_TIME;
  game.dueAt = now + wait;
  scheduleBots(game, now, BOT_TIMES[botLevel(undefined, game.botDifficulty)]);
}

// Chips are shown first. The cards and the placement order follow when this short step ends.
function startReveal(game: ShelfState, now: number): void {
  game.phase = 'reveal';
  game.turn += 1;
  schedule(game, now);
}

function startPlacement(game: ShelfState, now: number): void {
  const first = game.seats.findIndex((seat) => seat.id === game.first);
  const priority = (seat: ShelfSeat): number =>
    (game.seats.indexOf(seat) - first + game.seats.length) % game.seats.length;
  game.queue = game.seats
    .filter((seat) => !seat.departed)
    .sort(
      (a, b) =>
        Number(choiceOf(b).tint === WILD) - Number(choiceOf(a).tint === WILD) ||
        choiceOf(b).weight - choiceOf(a).weight ||
        priority(a) - priority(b),
    )
    .map((seat) => seat.id);
  game.phase = 'place';
  game.turn += 1;
  schedule(game, now);
}

function nextRound(game: ShelfState, now: number): void {
  const seats = game.seats.filter((seat) => !seat.departed);
  if (game.round >= game.limit || seats.length < Math.min(2, game.seats.length)) {
    finalize(game);
    return;
  }
  game.round += 1;
  game.turn += 1;
  game.phase = 'select';
  game.first = game.nextFirst;
  for (const seat of seats) {
    if (game.round === 8) resetInventory(seat);
    seat.choice = null;
    seat.passed = false;
  }
  schedule(game, now);
}

// Fewer penalty points rank higher. On equal points the player penalised more recently ranks lower. Players who were
// never penalised stay level: they share first place and keep seat order in `ranking`.
function finalize(game: ShelfState): void {
  const ranked = game.seats
    .filter((seat) => !seat.departed)
    .sort((a, b) => a.penalty - b.penalty || a.latestPenalty - b.latestPenalty);
  const lead = required(ranked[0], 'leader');
  const winners = ranked
    .filter((seat) => seat.penalty === lead.penalty && seat.latestPenalty === lead.latestPenalty)
    .map((seat) => seat.id);
  const span = Math.max(1, game.seats.length - 1);
  game.result = {
    winners,
    ranking: [...ranked.map((seat) => seat.id), ...[...game.leavers].reverse()],
    scores: Object.fromEntries(
      game.seats.map((seat) => [
        seat.id,
        seat.departed ? 0 : winners.includes(seat.id) ? 1 : 1 - ranked.indexOf(seat) / span,
      ]),
    ),
    pieces: Object.fromEntries(
      (game.seats.length > 1 ? winners : []).map((id) => [
        id,
        Math.floor(FIRST_PRIZE / winners.length),
      ]),
    ),
  };
  game.phase = 'finished';
  game.turn += 1;
}

// A rock with a colour chip that can no longer pass has nothing to decide, so the table places it like a dealer would.
function forced(game: ShelfState, seat: ShelfSeat): boolean {
  return choiceOf(seat).tint !== WILD && (seat.passed || game.queue.length <= 1);
}

/** Plays one move. True when accepted, else the refusal text; false when the move is unclear. */
function play(game: ShelfState, id: string, move: ShelfAction, now: number): true | string | false {
  const seat = seatOf(game, id);
  if (!seat || seat.departed || typeof move !== 'object') return false;
  if (game.phase === 'select' && move.action === 'select' && !seat.choice) {
    const { weight, tint } = move;
    if (typeof weight !== 'number' || !Number.isInteger(weight) || !seat.cards.includes(weight)) {
      return '아직 쓰지 않은 무게 카드를 골라 주세요.';
    }
    if (typeof tint !== 'number' || !Number.isInteger(tint) || !seat.chips[tint]) {
      return '남아 있는 색 칩을 골라 주세요.';
    }
    seat.cards.splice(seat.cards.indexOf(weight), 1);
    seat.chips[tint] = (seat.chips[tint] ?? 0) - 1;
    seat.choice = { weight, tint };
    if (game.seats.every((entry) => entry.departed || entry.choice)) startReveal(game, now);
    return true;
  }
  if (game.phase === 'select' && seat.choice) return '이미 바위와 색 칩을 골랐어요.';
  if (game.phase !== 'place' || game.queue[0] !== seat.id)
    return '내 차례가 되면 바위를 올릴 수 있어요.';
  if (move.action === 'pass') {
    if (seat.passed) return '이번 차례에는 이미 한 번 넘겼어요.';
    if (game.queue.length <= 1) return '마지막 순서에는 차례를 넘길 수 없어요.';
    seat.passed = true;
    game.queue.shift();
    const position = queued(game).findIndex((entry) => entry.passed);
    game.queue.splice(position < 0 ? game.queue.length : position, 0, seat.id);
    game.turn += 1;
    schedule(game, now);
    return true;
  }
  const { stack: target } = move;
  const mine = choiceOf(seat);
  if (
    move.action !== 'place' ||
    typeof target !== 'number' ||
    !Number.isInteger(target) ||
    target < 0 ||
    target >= TINT_COUNT ||
    (mine.tint !== WILD && mine.tint !== target)
  ) {
    return '바위와 같은 색의 받침대를 골라 주세요.';
  }
  const { weight, tint } = mine;
  const stack = required(game.stacks[target], 'stand');
  const penalty = sum(stack) + weight >= CAPACITY ? stack.length : 0;
  if (penalty) {
    seat.penalty += penalty;
    game.strikes += 1;
    seat.latestPenalty = game.strikes;
    game.nextFirst = seat.id;
    game.stacks[target] = [];
  }
  required(game.stacks[target], 'stand').push(weight);
  game.placed.push({ id, weight, tint, stack: target, round: game.round, penalty });
  game.queue.shift();
  if (game.queue.length) {
    game.turn += 1;
    schedule(game, now);
  } else nextRound(game, now);
  return true;
}

// A rainbow rock goes where it does not topple a stand. If every stand topples, it takes the fewest rocks.
function wildStack(game: ShelfState, weight: number): number {
  const totals = game.stacks.map(sum);
  const safe = range(TINT_COUNT).filter((index) => (totals[index] ?? 0) + weight < CAPACITY);
  if (safe.length) {
    return required(safe.sort((a, b) => (totals[a] ?? 0) - (totals[b] ?? 0))[0], 'safe stand');
  }
  return required(
    range(TINT_COUNT).sort(
      (a, b) => (game.stacks[a]?.length ?? 0) - (game.stacks[b]?.length ?? 0),
    )[0],
    'stand',
  );
}

function automated(game: ShelfState, seat: ShelfSeat): ShelfAction {
  const level = seat.bot ? botLevel(seat, game.botDifficulty) : 'easy';
  if (game.phase === 'place') {
    const { weight, tint } = choiceOf(seat);
    const stack = tint === WILD ? wildStack(game, weight) : tint;
    const topples = sum(game.stacks[stack] ?? []) + weight >= CAPACITY;
    if (seat.bot && !atMost(level, 'easy') && topples && !seat.passed && game.queue.length > 1) {
      return { action: 'pass' };
    }
    return { action: 'place', stack };
  }
  const kinds = seat.chips.flatMap((amount, tint) => (amount ? [tint] : []));
  const totals = game.stacks.map(sum);
  // Only a level with a share between none and all draws for it, so the other levels keep their random sequence.
  const share = SIMPLE_SHARE[level];
  if (share >= 1 || (share > 0 && drawInt(game.rng, 1, 100) <= share * 100)) {
    const plain = kinds.filter((tint) => tint !== WILD);
    const pool = plain.length ? plain : kinds;
    // About half the time beginner reads the public stands backwards and picks the colour of the heaviest one.
    const top = Math.max(...pool.map((other) => totals[other] ?? 0));
    const heaviest = pool.filter((tint) => tint === WILD || totals[tint] === top);
    const tints =
      level === 'beginner' && heaviest.length && drawInt(game.rng, 0, 1) ? heaviest : pool;
    return { action: 'select', weight: pick(game.rng, seat.cards), tint: pick(game.rng, tints) };
  }
  const rivals = game.seats.filter((entry) => !entry.departed).length - 1;
  const options = kinds.flatMap((tint) =>
    seat.cards.map((weight) => {
      const index = tint === WILD ? wildStack(game, weight) : tint;
      const total = (totals[index] ?? 0) + weight;
      const rocks = game.stacks[index]?.length ?? 0;
      if (total >= CAPACITY) return { weight, tint, score: -20 - 4 * rocks };
      // A rival who places an equal or heavier rock on the same stand first can push this rock over the limit.
      const exposed = weight > 0 && (totals[index] ?? 0) + 2 * weight >= CAPACITY;
      const danger =
        exposed && tint !== WILD
          ? Math.min(0.8, (rivals * (7 - weight)) / 21) * (rocks + 1) * DANGER_WEIGHT[level]
          : 0;
      return {
        weight,
        tint,
        score:
          (weight ? weight * 1.2 : -2) +
          (CAPACITY - 1 - total) / 4 -
          danger -
          (tint === WILD ? 4 : 0) +
          drawInt(game.rng, 0, JITTER[level]),
      };
    }),
  );
  options.sort((a, b) => b.score - a.score);
  const { weight, tint } = required(options[0], 'best option');
  return { action: 'select', weight, tint };
}

function advance(game: ShelfState, now: number): void {
  while (game.phase !== 'finished') {
    const due = game.dueAt;
    if (game.phase === 'select') {
      const dueOf = (seat: ShelfSeat): number => (seat.bot ? (botDueAt(game, seat) ?? due) : due);
      const progress = game.seats
        .filter((seat) => !seat.departed && !seat.choice)
        .sort((a, b) => dueOf(a) - dueOf(b));
      for (const seat of progress) {
        const at = dueOf(seat);
        if (now < at) return;
        play(game, seat.id, automated(game, seat), at);
      }
    } else if (game.phase === 'reveal') {
      if (now < due) return;
      startPlacement(game, due);
    } else {
      const seat = seatAt(game, required(game.queue[0], 'seat on turn'));
      const at = seat.bot || forced(game, seat) ? (botDueAt(game, seat) ?? due) : due;
      if (now < at) return;
      play(game, seat.id, automated(game, seat), at);
    }
  }
}

function leave(game: ShelfState, id: string, now: number): void {
  const seat = seatOf(game, id);
  if (!seat || seat.departed || game.result) return;
  seat.departed = true;
  game.leavers.push(id);
  const remaining = game.seats.filter((entry) => !entry.departed);
  if (remaining.length <= 1) {
    finalize(game);
    return;
  }
  const index = game.seats.indexOf(seat);
  const heir = required(
    range(game.seats.length)
      .map((step) => game.seats[(index + step) % game.seats.length])
      .find((entry) => entry && !entry.departed),
    'heir',
  ).id;
  if (game.nextFirst === id) game.nextFirst = heir;
  if (game.first === id) game.first = heir;
  if (game.phase === 'select' && remaining.every((entry) => entry.choice)) startReveal(game, now);
  else if (game.phase === 'place' && game.queue.includes(id)) {
    const active = game.queue[0] === id;
    game.queue = game.queue.filter((entry) => entry !== id);
    if (!game.queue.length) nextRound(game, now);
    else if (active) {
      game.turn += 1;
      schedule(game, now);
    }
  }
}

function view(game: ShelfState, viewer: Seat | 'spectator'): ShelfView {
  const self = typeof viewer === 'number' ? seatId(viewer) : undefined;
  const { phase, turn, round, limit, stacks, placed, result, dueAt } = game;
  const actorId = phase === 'place' ? game.queue[0] : undefined;
  const actor = seatOf(game, actorId);
  const open = phase === 'place' || phase === 'finished';
  const mine = seatOf(game, self);
  return {
    phase,
    turn,
    round,
    limit,
    stacks,
    placed,
    result,
    dueAt: phase === 'finished' ? null : dueAt,
    firstId: game.first,
    seats: game.seats.map(({ id, name, bot, choice, penalty, passed, departed }) => ({
      id,
      name,
      bot,
      penalty,
      passed,
      departed,
      locked: Boolean(choice),
      ...(choice && phase !== 'select' && { chip: choice.tint }),
      ...(choice && (id === self || open) && { choice }),
    })),
    activeId: actor?.id ?? null,
    forced: Boolean(actor && forced(game, actor)),
    order: [...game.queue],
    ...(mine && { inventory: { chips: mine.chips, cards: mine.cards } }),
  };
}

/** When `advance` must run next: the phase's deadline or the next waiting computer seat's move. */
function stepOf(game: ShelfState, now: Millis): Step<ShelfState> {
  if (game.phase === 'finished') return { state: game, deadline: null };
  let wakes: (number | undefined)[] = [];
  if (game.phase === 'select') {
    wakes = game.seats
      .filter((seat) => seat.bot && !seat.departed && !seat.choice)
      .map((seat) => botDueAt(game, seat));
  } else if (game.phase === 'place') {
    const seat = seatOf(game, game.queue[0]);
    if (seat && (seat.bot || forced(game, seat))) wakes = [botDueAt(game, seat)];
  }
  return { state: game, deadline: nextAfter(now, [game.dueAt, ...wakes]) };
}

const engine: GameEngine<ShelfState, ShelfAction, ShelfView, ShelfOptions> & {
  result(state: ShelfState): ShelfRoomResult | null;
} = {
  id: 'shelf',
  version: ENGINE_VERSION,
  create: (options, seed, seats, now) => stepOf(create(options, seed, seats, now), now),
  act(state, seat: Seat, action, now) {
    const game = cloneState(state);
    const outcome = play(game, seatId(seat), action, now);
    if (outcome !== true) return { reason: outcome || UNAVAILABLE };
    return stepOf(game, now);
  },
  advance(state, now) {
    const game = cloneState(state);
    advance(game, now);
    return stepOf(game, now);
  },
  leave(state, seat, now) {
    const game = cloneState(state);
    leave(game, seatId(seat), now);
    return stepOf(game, now);
  },
  view,
  /** The room's result by seat index: each seat's match score. */
  result: (state) => resultBySeat(state.result ?? undefined, state.seats.length),
};

export default engine;
