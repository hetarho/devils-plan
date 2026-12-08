// Russian Roulette (러시안 룰렛, GAMES-9): credits are spent on checks, ring turns and a shared pool over a ring of
// signal tiles that hides penalty tiles. Ported from games/roulette.mjs and its server.mjs handlers (ARCH-13).
// State is plain data, the RNG state included. The legacy result is an array carrying ranking, scores and pieces as
// properties, which JSON drops, so the array stays as `result` (the golden records pin it) and the rest lives in
// `outcome`.

import { botLevel, levelTable } from '../bots.ts';
import { createRng, int as drawInt, pick, shuffle, type RngState } from '../rng.ts';
import { range } from '../toolkit.ts';
import type { GameEngine, Millis, Seat, SeatInfo, Step, Viewer } from '../types.ts';
import { cloneState, seatId, UNAVAILABLE } from './shared/match.ts';
import { required } from './shared/required.ts';

export const ENGINE_VERSION = 1;

const STARTING_CREDITS = 16;
const SWAP_THRESHOLD = 6;
const BOT_DELAY = levelTable({ beginner: 1450, easy: 1050, normal: 650, hard: 450, expert: 300 });
const HUMAN_DELAY = 60000;
const CHOICE_DELAY = 30000;
// Bot level calibration (GAMES-20, T079; report in git at 322e1e1:spec/reports/261206-botcal.md) against five reference seats.
// Chance of a random affordable action instead of the level's rule.
const SLIP = levelTable({ beginner: 1, easy: 1, normal: 1 / 3, hard: 0, expert: 0 });
// Chance that a seat on a tile its checks showed as a penalty checks that tile again instead of leaving.
const DOUBT = levelTable({ beginner: 0.5, easy: 0, normal: 0, hard: 0, expert: 0 });
// Chance of leaving a penalty tile through the shared pool instead of turning the ring, and whether an unseen tile is
// checked privately while credits last. Both cost survival in the calibration, so `expert` turns the ring and checks
// publicly, and `hard` keeps them as its step below.
const QUIET_ESCAPE = levelTable({ beginner: 0, easy: 0, normal: 0, hard: 1 / 3, expert: 0 });
const PRIVATE_CHECK = levelTable({
  beginner: false,
  easy: false,
  normal: false,
  hard: true,
  expert: false,
});

export interface Tool {
  label: string;
  cost?: number;
  pair?: boolean;
  steps?: number;
  min?: number;
  max?: number;
}

export const TOOLS: Readonly<Record<string, Tool>> = Object.freeze({
  public: { label: '공개 확인', cost: 1, pair: true },
  private: { label: '비공개 확인', cost: 2, pair: true },
  rotate1: { label: '한 칸 회전', cost: 3, steps: 1 },
  rotate2: { label: '두 칸 회전', cost: 4, steps: 2 },
  swap: { label: '비공개 교환 적립', min: 1, max: 3 },
});

export interface CircuitOptions {
  difficulty?: string;
  /** The room's computer level; a seat without its own level plays at it (GAMES-11). */
  botDifficulty?: string;
}

export interface CircuitAction {
  tool: string;
  tile?: number;
  amount?: number;
}

export interface CircuitSeat {
  id: string;
  name: string;
  botDifficulty?: string;
  bot: boolean;
  credits: number;
  left: boolean;
}

export interface CircuitEvent {
  turn: number;
  actor: string;
  name: string;
  tool: string;
  label: string;
  timedOut?: boolean;
  tiles?: { tile: number; penalty: boolean }[];
  amount?: number;
  swapped?: boolean;
  forfeited?: boolean;
  pair?: number[];
}

export interface CircuitState {
  rng: RngState;
  /** The room's computer level, the fallback of a seat without its own. */
  botDifficulty: string | undefined;
  seats: CircuitSeat[];
  size: number;
  exhaustion: number;
  hazards: boolean[];
  offset: number;
  pool: number;
  current: number;
  turn: number;
  log: CircuitEvent[];
  pending: { event: CircuitEvent; publicDueAt: number } | null;
  leavers: string[];
  dueAt: number;
  /** Who survived, as the legacy `game.result` array. */
  result: { id: string; survived: boolean }[] | null;
  /** The legacy result's array properties: ranking, scores and pieces keyed by seat id. */
  outcome: {
    ranking: string[];
    scores: Record<string, number>;
    pieces: Record<string, number>;
  } | null;
}

export interface CircuitRoomResult {
  scores: number[];
  messages: (string | null)[];
  /** Pieces each seat wins, by seat index. */
  pieces: number[];
}

export type CircuitView = ReturnType<typeof view>;

// The broadcast table has six seats, six tiles with two penalties, and ends when three players are out of credits.
// A smaller table keeps one tile per seat so that every penalty still lands on a player. A lone player practises on
// the six-tile ring with five empty seats.
function layout(count: number): { size: number; penalties: number; exhaustion: number } {
  if (count < 2) return { size: 6, penalties: 2, exhaustion: 1 };
  return { size: count, penalties: count >= 5 ? 2 : 1, exhaustion: Math.ceil(count / 2) };
}

function create(
  options: CircuitOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): CircuitState {
  const rng = createRng(seed);
  const players = infos.map((info, index) => ({ ...info, id: seatId(index) }));
  const seats: CircuitSeat[] = shuffle(rng, players).map(({ id, name, bot, botDifficulty }) => ({
    id,
    name,
    ...(botDifficulty === undefined ? {} : { botDifficulty }),
    bot,
    credits: STARTING_CREDITS,
    left: false,
  }));
  const { size, penalties, exhaustion } = layout(seats.length);
  const penaltyTiles = shuffle(rng, range(size)).slice(0, penalties);
  const game: CircuitState = {
    rng,
    botDifficulty: options.botDifficulty,
    seats,
    size,
    exhaustion,
    hazards: range(size).map((tile) => penaltyTiles.includes(tile)),
    offset: 0,
    pool: 0,
    current: 0,
    turn: 1,
    log: [],
    pending: null,
    leavers: [],
    dueAt: 0,
    result: null,
    outcome: null,
  };
  game.dueAt = now + delay(game, seatAt(game, 0));
  return game;
}

const seatAt = (game: CircuitState, index: number): CircuitSeat => {
  const seat = game.seats[index];
  if (!seat) throw new Error('missing seat');
  return seat;
};

const toolOf = (name: string): Tool => {
  const tool = TOOLS[name];
  if (!tool) throw new Error('missing tool');
  return tool;
};

function delay(game: CircuitState, seat: CircuitSeat): number {
  return seat.bot ? BOT_DELAY[botLevel(seat, game.botDifficulty)] : HUMAN_DELAY;
}

const tileAtSeat = (game: CircuitState, seat: number): number =>
  (seat - game.offset + game.size) % game.size;

const pairAt = (game: CircuitState, tile: number): [number, number] => [
  tile,
  (tile + 1) % game.size,
];

const inspection = (game: CircuitState, tile: number): { tile: number; penalty: boolean }[] =>
  pairAt(game, tile).map((index) => ({ tile: index + 1, penalty: Boolean(game.hazards[index]) }));

const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value);

const isTool = (value: unknown): value is string =>
  typeof value === 'string' && Object.hasOwn(TOOLS, value);

/** The legacy refusal of a move, or undefined when the move is legal for the seat on turn. */
function moveError(game: CircuitState, value: unknown): string | undefined {
  const move = value as Partial<CircuitAction> | null;
  if (!move || typeof move !== 'object' || !isTool(move.tool)) {
    return '사용할 도구를 먼저 골라 주세요.';
  }
  const { tool, tile, amount } = move;
  const entry = toolOf(tool);
  const onRing = isWhole(tile) && tile >= 0 && tile < game.size;
  if (game.pending)
    return tool === 'swap' && onRing ? undefined : '바꿀 두 번째 타일을 골라 주세요.';
  const { credits } = seatAt(game, game.current);
  if (tool === 'swap') {
    const min = entry.min ?? 0;
    const max = entry.max ?? 0;
    if (!isWhole(amount) || amount < min || amount > max) {
      return `교환에 쓸 크레딧을 ${String(min)}~${String(max)}개 사이에서 골라 주세요.`;
    }
    if (amount > credits) return '보유한 크레딧보다 많이 쓸 수 없어요.';
    if (tile !== undefined && !onRing) return '교환할 타일을 원판에서 골라 주세요.';
  } else {
    if (entry.pair && !onRing) return '확인할 타일을 원판에서 골라 주세요.';
    if ((entry.cost ?? 0) > credits) return '도구를 쓰기에는 크레딧이 부족해요.';
  }
  return undefined;
}

const validTurn = (game: CircuitState, value: unknown): boolean => !moveError(game, value);

const roundFor = (game: CircuitState): number =>
  Math.ceil(Math.floor(game.turn) / game.seats.length);

// Tiles are opened from tile 1 clockwise. Players away from a penalty tile survive and earn one piece each.
function finish(game: CircuitState): void {
  const hit = (seat: CircuitSeat): boolean =>
    Boolean(game.hazards[tileAtSeat(game, game.seats.indexOf(seat))]);
  const present = game.seats.filter((seat) => !seat.left);
  const survivors = present.filter((seat) => !hit(seat));
  game.result = game.seats.map((seat) => ({ id: seat.id, survived: !hit(seat) }));
  game.outcome = {
    ranking: [
      ...survivors.map((seat) => seat.id),
      ...present.filter(hit).map((seat) => seat.id),
      ...[...game.leavers].reverse(),
    ],
    scores: Object.fromEntries(
      game.seats.map((seat) => [seat.id, Number(survivors.includes(seat))]),
    ),
    pieces: Object.fromEntries(
      (game.seats.length > 1 ? survivors : []).map((seat) => [seat.id, 1]),
    ),
  };
}

function nextSeat(game: CircuitState, now: Millis): void {
  if (game.seats.filter((seat) => !seat.credits).length >= game.exhaustion) {
    finish(game);
    return;
  }
  do {
    game.turn += 1;
    const firstSeat = roundFor(game) - 1;
    const turnInRound = (game.turn - 1) % game.seats.length;
    game.current = (firstSeat + turnInRound) % game.seats.length;
    const seat = seatAt(game, game.current);
    if (!seat.credits) {
      game.log.push({
        turn: game.turn,
        actor: seat.id,
        name: seat.name,
        tool: 'pass',
        label: '자동 패스',
      });
    }
  } while (!seatAt(game, game.current).credits);
  game.dueAt = now + delay(game, seatAt(game, game.current));
}

// The seat whose deposit fills the pool names two neighbouring tiles. Without a tile the right lapses.
function settleExchange(game: CircuitState, tile: number | undefined, now: Millis): void {
  const pending = game.pending;
  if (!pending) throw new Error('no exchange pending');
  const { event } = pending;
  game.pending = null;
  game.turn = Math.floor(game.turn);
  if (tile === undefined) event.forfeited = true;
  else {
    const [first, second] = pairAt(game, tile);
    const swapped = [
      required(game.hazards[second], 'tile'),
      required(game.hazards[first], 'tile'),
    ] as const;
    [game.hazards[first], game.hazards[second]] = swapped;
    event.pair = [first + 1, second + 1];
  }
  event.swapped = tile !== undefined;
  game.log.push(event);
  nextSeat(game, now);
}

function playTurn(game: CircuitState, move: CircuitAction, now: Millis, timedOut = false): void {
  if (game.pending) {
    settleExchange(game, move.tile, now);
    return;
  }
  const seat = seatAt(game, game.current);
  const { tool, tile, amount } = move;
  const { label, cost, steps } = toolOf(tool);
  const event: CircuitEvent = { turn: game.turn, actor: seat.id, name: seat.name, tool, label };
  if (timedOut) event.timedOut = true;
  if (tool === 'swap') {
    const spent = required(amount, 'amount');
    seat.credits -= spent;
    game.pool += spent;
    event.amount = spent;
    if (game.pool >= SWAP_THRESHOLD) {
      // Credits beyond the threshold are lost with the pool.
      game.pool = 0;
      game.pending = { event, publicDueAt: game.dueAt };
      if (tile !== undefined) {
        settleExchange(game, tile, now);
        return;
      }
      game.turn += 0.5;
      game.dueAt = now + CHOICE_DELAY;
      return;
    }
    event.swapped = false;
  } else {
    seat.credits -= cost ?? 0;
    if (steps) game.offset = (game.offset + steps) % game.size;
    else event.tiles = inspection(game, required(tile, 'tile'));
  }
  game.log.push(event);
  nextSeat(game, now);
}

// What a seat can know: every public check, its own private checks, and the tiles it exchanged itself.
function knownTiles(game: CircuitState, seat: CircuitSeat): Map<number, boolean> {
  const known = new Map<number, boolean>();
  for (const event of game.log) {
    const mine = event.actor === seat.id;
    if (event.tiles && (mine || event.tool === 'public')) {
      for (const { tile, penalty } of event.tiles) known.set(tile - 1, penalty);
    }
    if (mine && event.swapped && event.pair) {
      const [first, second] = event.pair.map((tile) => tile - 1) as [number, number];
      const moved: [number, boolean | undefined][] = [
        [first, known.get(second)],
        [second, known.get(first)],
      ];
      for (const [tile, penalty] of moved) {
        if (penalty === undefined) known.delete(tile);
        else known.set(tile, penalty);
      }
    }
  }
  return known;
}

function automatedMove(game: CircuitState, seat: CircuitSeat): CircuitAction {
  const { size, rng } = game;
  const mine = tileAtSeat(game, game.current);
  if (!seat.bot) return { tool: 'public', tile: mine };
  const level = botLevel(seat, game.botDifficulty);
  const most = Math.min(seat.credits, toolOf('swap').max ?? 0);
  const candidates: CircuitAction[] = [
    { tool: 'public', tile: mine },
    { tool: 'private', tile: mine },
    { tool: 'rotate1' },
    { tool: 'rotate2' },
    { tool: 'swap', tile: drawInt(rng, 0, size - 1), amount: drawInt(rng, 1, most) },
  ];
  const available = candidates.filter((value) => validTurn(game, value));
  const chance = (value: number): boolean =>
    value >= 1 || (value > 0 && drawInt(rng, 0, 999) < value * 1000);
  const known = knownTiles(game, seat);
  if (DOUBT[level] && known.get(mine) === true) {
    // It checks its own tile again even when its checks already showed a penalty there.
    const recheck = available.filter(({ tool }) => tool === 'public' || tool === 'private');
    if (recheck.length && chance(DOUBT[level])) return pick(rng, recheck);
  }
  if (chance(SLIP[level])) return pick(rng, available);

  const after = (steps: number): boolean | undefined =>
    known.get((mine - (steps % size) + size) % size);
  const next = (mine + 1) % size;
  const previous = (mine + size - 1) % size;
  if (after(0) === true) {
    // Leave a penalty tile by turning the ring, or quietly by trading it to a neighbour through the shared pool.
    const escape =
      [next, previous].find((tile) => known.get(tile) === false) ??
      [next, previous].find((tile) => !known.has(tile));
    const deposit: CircuitAction | undefined =
      escape === undefined
        ? undefined
        : { tool: 'swap', tile: escape === next ? mine : previous, amount: most };
    if (deposit && seat.credits >= SWAP_THRESHOLD && chance(QUIET_ESCAPE[level])) return deposit;
    for (const wanted of [false, undefined]) {
      const turn = available.find(({ tool }) => {
        const steps = toolOf(tool).steps;
        return steps !== undefined && steps % size !== 0 && after(steps) === wanted;
      });
      if (turn) return turn;
    }
    return deposit ?? required(available[0], 'move');
  }
  if (after(0) === undefined) {
    const tile = known.has(next) && !known.has(previous) ? previous : mine;
    return {
      tool: PRIVATE_CHECK[level] && seat.credits > SWAP_THRESHOLD ? 'private' : 'public',
      tile,
    };
  }
  const unseen = range(size).find((tile) => !known.has(tile));
  return {
    tool: 'public',
    tile:
      unseen === undefined
        ? mine
        : known.has((unseen + 1) % size)
          ? (unseen + size - 1) % size
          : unseen,
  };
}

function advance(game: CircuitState, now: Millis): void {
  while (!game.result && now >= game.dueAt) {
    const seat = seatAt(game, game.current);
    if (game.pending) settleExchange(game, undefined, game.dueAt);
    else playTurn(game, automatedMove(game, seat), game.dueAt, !seat.bot);
  }
}

function leave(game: CircuitState, id: string, now: Millis): void {
  const seat = game.seats.find((player) => player.id === id);
  if (!seat || seat.left || game.result) return;
  seat.left = true;
  seat.credits = 0;
  game.leavers.push(id);
  if (seatAt(game, game.current) !== seat) return;
  if (game.pending) settleExchange(game, undefined, now);
  else nextSeat(game, now);
}

function view(game: CircuitState, selfId: string | undefined) {
  const viewer = game.seats.find((seat) => seat.id === selfId);
  const choosing = Boolean(game.pending) && seatAt(game, game.current) === viewer;
  return {
    credits: viewer?.credits,
    activeId: game.result ? null : seatAt(game, game.current).id,
    round: roundFor(game),
    tileCount: game.size,
    penaltyCount: game.hazards.filter(Boolean).length,
    exhaustionLimit: game.exhaustion,
    positions: range(game.size).map((index) => tileAtSeat(game, index) + 1),
    // Only the seat that won the exchange sees the extra half step, so the others cannot tell that it happened.
    turn: choosing ? game.turn : Math.floor(game.turn),
    dueAt: game.pending && !choosing ? game.pending.publicDueAt : game.dueAt,
    choosing,
    tools: TOOLS,
    seats: game.seats.map(({ id, name, bot }, index) => ({
      id,
      name,
      bot,
      position: index,
      tile: tileAtSeat(game, index) + 1,
    })),
    log: game.log.map((event) => {
      if (
        event.actor === selfId ||
        (event.tool !== 'private' && event.tool !== 'swap' && event.tool !== 'pass')
      ) {
        return event;
      }
      const { turn, actor, name } = event;
      return { turn, actor, name, label: '비공개 행동' };
    }),
    opened: game.result
      ? range(game.size).map((tile) => ({
          tile: tile + 1,
          id: game.seats[(tile + game.offset) % game.size]?.id ?? null,
          penalty: Boolean(game.hazards[tile]),
        }))
      : undefined,
    result: game.result,
  };
}

/** When `advance` must run next: the turn clock, or nothing once the tiles are opened. */
const stepOf = (game: CircuitState): Step<CircuitState> => ({
  state: game,
  deadline: game.result ? null : game.dueAt,
});

/** The room's result by seat index: survival is the score, and each survivor wins a piece. */
function roomResult(state: CircuitState): CircuitRoomResult | null {
  const { result, outcome } = state;
  if (!result || !outcome) return null;
  const ids = state.seats.map((_, index) => seatId(index));
  return {
    scores: ids.map((id) => outcome.scores[id] ?? 0),
    messages: ids.map((id) =>
      result.find((seat) => seat.id === id)?.survived
        ? '벌점 타일을 피했어요.'
        : '벌점 타일이 내 자리에 놓였어요.',
    ),
    pieces: ids.map((id) => outcome.pieces[id] ?? 0),
  };
}

const engine: GameEngine<CircuitState, CircuitAction, CircuitView, CircuitOptions> & {
  result(state: CircuitState): CircuitRoomResult | null;
} = {
  id: 'circuit',
  version: ENGINE_VERSION,
  create: (options, seed, seats, now) => stepOf(create(options, seed, seats, now)),
  act(state, seat: Seat, action, now) {
    const game = cloneState(state);
    if (game.result || seatAt(game, game.current).id !== seatId(seat)) {
      return {
        reason: game.result ? UNAVAILABLE : '내 차례에만 도구를 쓸 수 있어요.',
      };
    }
    const error = moveError(game, action);
    if (error) return { reason: error };
    playTurn(game, action, now);
    return stepOf(game);
  },
  advance(state, now) {
    const game = cloneState(state);
    advance(game, now);
    return stepOf(game);
  },
  leave(state, seat, now) {
    const game = cloneState(state);
    leave(game, seatId(seat), now);
    return stepOf(game);
  },
  view: (state, viewer: Viewer) => view(state, viewer === 'spectator' ? undefined : seatId(viewer)),
  result: roomResult,
};

export default engine;
