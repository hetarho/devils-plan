// Point Gomoku (GAMES-13): one shared 19×19 board, three marked points a round, coins bid on them in secret.
// Ported from games/gomoku.mjs and public/gomoku-rules.js (ARCH-13). State is plain data, the RNG state included.

import {
  atLeast,
  atMost,
  botDueAt,
  botLevel,
  levelTable,
  scheduleBots,
  type BotLevel,
} from '../bots.ts';
import { createRng, int, pick, shuffle, type RngState } from '../rng.ts';
import type { GameEngine, Millis, Seat, SeatInfo, Step, Viewer } from '../types.ts';
import { cloneState, nextAfter, seatId, UNAVAILABLE } from './shared/match.ts';
import { required } from './shared/required.ts';

export const ENGINE_VERSION = 1;

export const GOMOKU_SIZE = 19;
export const GOMOKU_FIELDS = GOMOKU_SIZE ** 2;
export const GOMOKU_AXES: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

const TURN_TIME = 90000;
const ROUND_COINS = 10;
const MINIMUM_BID = 1;
const RETURN_PIECES = 5;
const FIVE = 10000;
/** A stone's value by the run it joins and its open ends. */
const PATTERNS: readonly (readonly number[])[] = [
  [],
  [0, 1, 3],
  [0, 8, 30],
  [0, 60, 300],
  [0, 400, 2000],
];
const AUTOMATED_TIME = levelTable({
  beginner: 1850,
  easy: 1350,
  normal: 940,
  hard: 700,
  expert: 500,
});
/** The most random weight added to a line's value when a bot chooses its target, in tenths. */
const TARGET_NOISE = levelTable({ beginner: 180, easy: 90, normal: 10, hard: 10, expert: 10 });
/** How much of the rival's shape on a point a bot counts against marking it. */
const TARGET_GUARD = levelTable({ beginner: 0, easy: 0, normal: 0, hard: 0.5, expert: 1 });
/** How many coins a bot's planned budget may stray either way. Beginner bids at random instead. */
const BUDGET_SWING = levelTable({ beginner: 5, easy: 5, normal: 2, hard: 0, expert: 0 });

export type Cell = number | null;
export type Phase = 'target' | 'bid' | 'finished';
export type Reason = 'five' | 'tie' | 'blocked' | 'left';

export interface GomokuSeat {
  id: string;
  name: string;
  bot: boolean;
  botDifficulty?: BotLevel;
  color: number;
  coins: number;
  bid: number[] | null;
}

export interface GomokuResult {
  winners: string[];
  lines: number[][];
  reason: Reason;
  ranking: string[];
  pieces: Record<string, number>;
}

export interface GomokuState {
  board: Cell[];
  seats: GomokuSeat[];
  rng: RngState;
  difficulty: string;
  phase: Phase;
  round: number;
  revision: number;
  selector: number;
  marks: number[];
  past: { cells: number[]; round: number } | null;
  result: GomokuResult | null;
  dueAt?: number;
  botStart?: number;
  botAt?: number;
}

export interface GomokuOptions {
  difficulty?: string;
  botDifficulty?: BotLevel;
  /** The seat that marks first, when a tournament names the player who waited longer; otherwise drawn. */
  first?: Seat;
}

export type GomokuAction = Record<string, unknown>;

export interface GomokuView {
  size: number;
  board: Cell[];
  phase: Phase;
  round: number;
  turn: number;
  dueAt: number | null;
  activeId: string | null;
  selectorId: string | null;
  seats: { id: string; name: string; bot: boolean; color: number; locked: boolean }[];
  coins?: number;
  bid: number[] | null;
  marks: number[];
  last: { cells: number[]; round: number } | null;
  result: GomokuResult | null;
}

export interface GomokuRoomResult {
  scores: number[];
  messages: string[];
  pieces: number[];
}

// ---- the board rules (public/gomoku-rules.js) ----

const coordinates = (index: number): [number, number] => [
  index % GOMOKU_SIZE,
  Math.floor(index / GOMOKU_SIZE),
];

/** The index of a point, or -1 outside the board. */
export function gomokuField(x: number, y: number): number {
  if (x < 0 || y < 0 || x >= GOMOKU_SIZE || y >= GOMOKU_SIZE) return -1;
  return y * GOMOKU_SIZE + x;
}

const onBoard = (cell: unknown): cell is number =>
  Number.isInteger(cell) && (cell as number) >= 0 && (cell as number) < GOMOKU_FIELDS;

/** What the board holds at a point; `undefined` off the board. */
const at = (board: readonly Cell[], index: number): Cell | undefined => board[index];

/** The three empty points on one line between two points two steps apart, in index order, or null. */
export function gomokuLine(board: readonly Cell[], start: unknown, end: unknown): number[] | null {
  if (!onBoard(start) || !onBoard(end)) return null;
  const [x, y] = coordinates(start);
  const [endX, endY] = coordinates(end);
  const dx = endX - x;
  const dy = endY - y;
  if (![0, 2].includes(Math.abs(dx)) || ![0, 2].includes(Math.abs(dy)) || (!dx && !dy)) return null;
  const middle = gomokuField(x + dx / 2, y + dy / 2);
  const line = [start, middle, end].sort((a, b) => a - b);
  return line.every((cell) => board[cell] === null) ? line : null;
}

/** Every legal triple of empty points. */
export function gomokuOptions(board: readonly Cell[]): number[][] {
  const options: number[][] = [];
  for (let start = 0; start < GOMOKU_FIELDS; start += 1) {
    if (board[start] !== null) continue;
    const [x, y] = coordinates(start);
    for (const [dx, dy] of GOMOKU_AXES) {
      const line = gomokuLine(board, start, gomokuField(x + dx * 2, y + dy * 2));
      if (line) options.push(line);
    }
  }
  return options;
}

/** Every run of exactly five stones of `color`, each as its five points. */
export function gomokuWins(board: readonly Cell[], color: number): number[][] {
  const wins: number[][] = [];
  for (let index = 0; index < board.length; index += 1) {
    if (board[index] !== color) continue;
    const [x, y] = coordinates(index);
    for (const [dx, dy] of GOMOKU_AXES) {
      if (at(board, gomokuField(x - dx, y - dy)) === color) continue;
      const line: number[] = [];
      for (
        let step = 0;
        at(board, gomokuField(x + step * dx, y + step * dy)) === color;
        step += 1
      ) {
        line.push(gomokuField(x + step * dx, y + step * dy));
      }
      if (line.length === 5) wins.push(line);
    }
  }
  return wins;
}

// ---- the match (games/gomoku.mjs) ----

function schedule(game: GomokuState, now: Millis): void {
  if (game.phase === 'finished') {
    delete game.dueAt;
    return;
  }
  game.dueAt = now + TURN_TIME;
  scheduleBots(game, now, AUTOMATED_TIME[botLevel(undefined, game.difficulty)]);
}

function finish(
  game: GomokuState,
  winners: string[],
  reason: Reason,
  lines: number[][] = [],
  left: string[] = [],
): void {
  const place = (id: string): number =>
    left.includes(id) ? 2 : Number(winners.length !== 1 || winners[0] !== id);
  game.phase = 'finished';
  game.revision += 1;
  game.result = {
    winners,
    lines,
    reason,
    ranking: game.seats.map((seat) => seat.id).sort((a, b) => place(a) - place(b)),
    pieces:
      game.seats.length > 1 && winners.length === 1
        ? { [required(winners[0], 'winner')]: RETURN_PIECES }
        : {},
  };
  delete game.dueAt;
  delete game.botAt;
}

function reveal(game: GomokuState, now: Millis): void {
  const bids = game.seats.map((seat) => required(seat.bid, 'bid'));
  for (const [index, cell] of game.marks.entries()) {
    const owner =
      game.seats.length === 1
        ? 0
        : required(bids[0]?.[index], 'bid') === required(bids[1]?.[index], 'bid')
          ? 1 - game.selector
          : Number(required(bids[1]?.[index], 'bid') > required(bids[0]?.[index], 'bid'));
    game.board[cell] = required(game.seats[owner], 'seat').color;
  }
  const lines = game.seats.map((seat) => gomokuWins(game.board, seat.color));
  const most = Math.max(...lines.map((line) => line.length));
  game.past = { cells: game.marks, round: game.round };
  if (most) {
    const winners = game.seats
      .filter((_, index) => required(lines[index], 'lines').length === most)
      .map((seat) => seat.id);
    finish(game, winners, winners.length === 1 ? 'five' : 'tie', lines.flat());
  } else if (!gomokuOptions(game.board).length) {
    finish(
      game,
      game.seats.map((seat) => seat.id),
      'blocked',
    );
  } else {
    for (const seat of game.seats) {
      const spent = required(seat.bid, 'bid').reduce((sum, coin) => sum + coin, 0);
      seat.coins = ROUND_COINS + Math.floor((seat.coins - spent) / 2);
      seat.bid = null;
    }
    game.selector = (game.selector + 1) % game.seats.length;
    game.round += 1;
    game.revision += 1;
    game.marks = [];
    game.phase = 'target';
    schedule(game, now);
  }
}

/** True when accepted, else the reason worded for the player ('' for the generic refusal). */
function play(game: GomokuState, id: string, move: unknown, now: Millis): true | string {
  const player = game.seats.find((seat) => seat.id === id);
  if (!player || !move || typeof move !== 'object') return '';
  const action = move as GomokuAction;
  if (game.phase === 'target' && action.action === 'target') {
    if (game.seats[game.selector] !== player) return '지점을 고를 차례인 참가자를 기다려 주세요.';
    const line = gomokuLine(game.board, action.start, action.end);
    if (!line) return '한 줄에 이어진 빈 지점 세 곳을 골라 주세요.';
    game.marks = line;
    game.phase = 'bid';
    game.revision += 1;
    schedule(game, now);
    return true;
  }
  if (player.bid) return '이미 세 지점의 칩을 제출했어요.';
  if (game.phase !== 'bid' || action.action !== 'bid')
    return '지점 세 곳이 정해지면 칩을 걸 수 있어요.';
  const { coins } = action;
  if (
    !Array.isArray(coins) ||
    coins.length !== 3 ||
    coins.some((coin) => !Number.isInteger(coin) || (coin as number) < MINIMUM_BID)
  ) {
    return `지점 세 곳에 각각 칩 ${String(MINIMUM_BID)}개 이상을 걸어 주세요.`;
  }
  const bids = coins as number[];
  if (bids.reduce((total, coin) => total + coin, 0) > player.coins) {
    return '걸려는 칩이 보유한 칩보다 많아요.';
  }
  player.bid = bids.slice();
  if (game.seats.every((seat) => seat.bid)) reveal(game, now);
  return true;
}

// ---- computer seats ----

/** Bot estimate of one stone: the longest run it would join on each axis, counted only where exactly five can still fit. */
function shape(board: readonly Cell[], index: number, color: number): number {
  const x = index % GOMOKU_SIZE;
  const y = Math.floor(index / GOMOKU_SIZE);
  const look = (step: number, dx: number, dy: number): Cell | undefined =>
    at(board, gomokuField(x + step * dx, y + step * dy));
  let value = 0;
  for (const [dx, dy] of GOMOKU_AXES) {
    let run = 1;
    let room = 0;
    let open = 0;
    for (const sign of [1, -1]) {
      let step = sign;
      while (look(step, dx, dy) === color) step += sign;
      run += Math.abs(step) - 1;
      open += Number(look(step, dx, dy) === null);
      for (
        let reach = 0;
        reach < 4 && [null, color].includes(look(step + reach * sign, dx, dy) as Cell);
        reach += 1
      ) {
        room += 1;
      }
    }
    value +=
      run === 5 ? FIVE : run > 5 || run + room < 5 ? 0 : required(PATTERNS[run]?.[open], 'pattern');
  }
  return value;
}

function centre(index: number): number {
  const middle = (GOMOKU_SIZE - 1) / 2;
  return (
    -(
      Math.abs((index % GOMOKU_SIZE) - middle) + Math.abs(Math.floor(index / GOMOKU_SIZE) - middle)
    ) / 20
  );
}

function targets(game: GomokuState, seat: GomokuSeat): number[] {
  const options = gomokuOptions(game.board);
  if (!seat.bot) return pick(game.rng, options);
  const level = botLevel(seat, game.difficulty);
  const worth = new Map<number, number>();
  for (const cell of new Set(options.flat())) {
    worth.set(
      cell,
      shape(game.board, cell, seat.color) +
        centre(cell) -
        TARGET_GUARD[level] * shape(game.board, cell, 1 - seat.color),
    );
  }
  let best = -Infinity;
  let selected: number[] | undefined;
  for (const line of options) {
    const value = line.reduce(
      (sum, cell) => sum + required(worth.get(cell), 'worth'),
      int(game.rng, 0, TARGET_NOISE[level]) / 10,
    );
    if (value > best) {
      best = value;
      selected = line;
    }
  }
  return required(selected, 'target');
}

/** Stones that would finish exactly five when one side takes them together count as decisive for both sides. */
function decisive(game: GomokuState, color: number): number[] {
  const boost = game.marks.map(() => 0);
  for (let subset = 1; subset < 8; subset += 1) {
    const cells = game.marks.filter((_, index) => subset & (1 << index));
    const board = game.board.slice();
    for (const cell of cells) board[cell] = color;
    if (!gomokuWins(board, color).length) continue;
    for (const [index, cell] of game.marks.entries()) {
      if (cells.includes(cell))
        boost[index] = Math.max(boost[index] ?? 0, FIVE / cells.length ** 2);
    }
  }
  return boost;
}

function bidFor(game: GomokuState, seat: GomokuSeat): number[] {
  const plan = game.marks.map(() => MINIMUM_BID);
  const spare = seat.coins - MINIMUM_BID * plan.length;
  if (!seat.bot || spare <= 0) return plan;
  const level = botLevel(seat, game.difficulty);
  if (atMost(level, 'beginner')) {
    for (let coin = int(game.rng, 1, Math.min(spare, 6)); coin > 0; coin -= 1) {
      const index = int(game.rng, 0, 2);
      plan[index] = required(plan[index], 'plan') + 1;
    }
    return plan;
  }
  const rival = 1 - seat.color;
  const attack = decisive(game, seat.color);
  const defence = decisive(game, rival);
  const stakes = game.marks.map(
    (cell, index) =>
      Math.max(required(attack[index], 'attack'), shape(game.board, cell, seat.color)) +
      Math.max(required(defence[index], 'defence'), shape(game.board, cell, rival)) *
        (atLeast(level, 'hard') ? 1 : 0.7),
  );
  const top = Math.max(...stakes);
  const share = top >= FIVE / 9 ? 1 : top >= 300 ? 0.75 : top >= 60 ? 0.5 : top >= 8 ? 0.35 : 0.2;
  const budget = Math.max(
    0,
    Math.min(
      spare,
      Math.round(spare * share) +
        (BUDGET_SWING[level] ? int(game.rng, -BUDGET_SWING[level], BUDGET_SWING[level]) : 0),
    ),
  );
  const weights = stakes.map((stake) => (top >= FIVE / 9 && stake < top / 4 ? 0 : stake + 1));
  const total = weights.reduce((sum, value) => sum + value, 0);
  let left = budget;
  for (const [index, value] of weights.entries()) {
    const coins = Math.floor((budget * value) / total);
    plan[index] = required(plan[index], 'plan') + coins;
    left -= coins;
  }
  const best = stakes.indexOf(top);
  plan[best] = required(plan[best], 'plan') + left;
  return plan;
}

/** When a seat acts on its own: a computer at its own time, a person at the turn limit. */
const actsAt = (game: GomokuState, seat: GomokuSeat, limit: number): number =>
  seat.bot ? (botDueAt(game, seat, game.difficulty) ?? limit) : limit;

function advanceMatch(game: GomokuState, now: Millis): void {
  while (game.dueAt !== undefined) {
    const limit = game.dueAt;
    if (game.phase === 'target') {
      const seat = required(game.seats[game.selector], 'selector');
      const when = actsAt(game, seat, limit);
      if (now < when) return;
      const line = targets(game, seat);
      play(game, seat.id, { action: 'target', start: line[0], end: line[2] }, when);
    } else {
      const outstanding = game.seats
        .filter((seat) => !seat.bid)
        .sort((a, b) => actsAt(game, a, limit) - actsAt(game, b, limit));
      for (const seat of outstanding) {
        const when = actsAt(game, seat, limit);
        if (now < when) return;
        play(game, seat.id, { action: 'bid', coins: bidFor(game, seat) }, when);
      }
    }
  }
}

function leaveMatch(game: GomokuState, id: string): void {
  if (game.phase === 'finished' || !game.seats.some((seat) => seat.id === id)) return;
  finish(
    game,
    game.seats.filter((seat) => seat.id !== id).map((seat) => seat.id),
    'left',
    [],
    [id],
  );
}

// ---- the engine contract ----

function create(
  options: GomokuOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): GomokuState {
  const rng = createRng(seed);
  const players = infos.map((info, index) => ({ ...info, id: seatId(index) }));
  const firstId = options.first === undefined ? undefined : seatId(options.first);
  const order = shuffle(rng, players).sort(
    (a, b) => Number(b.id === firstId) - Number(a.id === firstId),
  );
  const seats = order.map(({ id, name, bot, botDifficulty }, color): GomokuSeat => ({
    id,
    name,
    bot,
    ...(botDifficulty !== undefined && { botDifficulty }),
    color,
    coins: ROUND_COINS,
    bid: null,
  }));
  const game: GomokuState = {
    board: Array<Cell>(GOMOKU_FIELDS).fill(null),
    seats,
    rng,
    difficulty: options.botDifficulty ?? options.difficulty ?? 'normal',
    phase: 'target',
    round: 1,
    revision: 1,
    selector: 0,
    marks: [],
    past: null,
    result: null,
  };
  schedule(game, now);
  return game;
}

function view(game: GomokuState, viewer: Viewer): GomokuView {
  const mine =
    viewer === 'spectator' ? undefined : game.seats.find((seat) => seat.id === seatId(viewer));
  const selector = required(game.seats[game.selector], 'selector').id;
  return {
    size: GOMOKU_SIZE,
    board: game.board,
    phase: game.phase,
    round: game.round,
    turn: game.revision,
    dueAt: game.dueAt ?? null,
    activeId: game.phase === 'target' ? selector : null,
    selectorId: game.phase === 'finished' ? null : selector,
    seats: game.seats.map(({ id, name, bot, color, bid }) => ({
      id,
      name,
      bot,
      color,
      locked: Boolean(bid),
    })),
    ...(mine && { coins: mine.coins }),
    bid: mine?.bid ?? null,
    marks: game.marks,
    last: game.past,
    result: game.result,
  };
}

/** When `advance` must run next: the turn limit or the next computer seat's move. */
function stepOf(game: GomokuState, now: Millis): Step<GomokuState> {
  if (game.dueAt === undefined) return { state: game, deadline: null };
  const waiting =
    game.phase === 'target'
      ? [required(game.seats[game.selector], 'selector')].filter((seat) => seat.bot)
      : game.seats.filter((seat) => seat.bot && !seat.bid);
  const wakes = waiting.map((seat) => botDueAt(game, seat, game.difficulty));
  return { state: game, deadline: nextAfter(now, [game.dueAt, ...wakes]) };
}

const engine: GameEngine<GomokuState, GomokuAction, GomokuView, GomokuOptions> & {
  result(state: GomokuState): GomokuRoomResult | null;
} = {
  id: 'link-auction',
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
    advanceMatch(game, now);
    return stepOf(game, now);
  },
  leave(state, seat, now) {
    const game = cloneState(state);
    leaveMatch(game, seatId(seat));
    return stepOf(game, now);
  },
  view,
  /** A sole winner takes the match, joint winners share it; the sole winner also gets the pieces. */
  result(state) {
    const { result } = state;
    if (!result) return null;
    const ids = state.seats.map((_, index) => seatId(index));
    return {
      scores: ids.map((id) =>
        result.winners.includes(id) ? (result.winners.length === 1 ? 1 : 0.5) : 0,
      ),
      messages: ids.map((id) =>
        result.winners.includes(id) ? (result.winners.length === 1 ? '승리' : '무승부') : '패배',
      ),
      pieces: ids.map((id) => result.pieces[id] ?? 0),
    };
  },
};

export default engine;
