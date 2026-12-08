// Equation Tower (수식의 탑), ported from the `towerMatch` of games/matches/workbench-tower.mjs (ARCH-7, ARCH-13).
// Seats bid how few moves a target tower needs, undercut once, and the lowest bidder builds it on the shared
// stacks; the first to seven points wins and a tie for last plays an overtime.

import { botDueAt, botLevel, levelTable, scheduleBots } from '../bots.ts';
import { levelValues } from '../levels.ts';
import { createRng, int, shuffle, type RngState } from '../rng.ts';
import { range } from '../toolkit.ts';
import type { GameEngine, Millis, SeatInfo, Step, Viewer } from '../types.ts';
import {
  cloneState,
  nextAfter,
  resultBySeat,
  seatId,
  UNAVAILABLE,
  type LegacyResult,
} from './shared/match.ts';
import { required } from './shared/required.ts';

export const ENGINE_VERSION = 3;

// Broadcast values: 5 min to open the bidding, 2 min to undercut, 2 min to build, first to 7 points, 3 pieces for first place.
const BID_TIME = 5 * 60 * 1000;
const COUNTER_TIME = 2 * 60 * 1000;
const TURN_TIME = 2 * 60 * 1000;
const TARGET = 7;
const PRIZE = 3;
// Site values: time to type the number after the buzzer, and how long bots think.
const DECLARE_TIME = 10000;
// GAMES-20: normal is an average-player estimate (the reference tower player of the all-game calibration).
const botBidDelay = levelTable({
  beginner: 188000,
  easy: 163000,
  normal: 135000,
  hard: 20000,
  expert: 13850,
});
// How much later than its bid delay a bot may first buzz in a round, drawn per round. `normal` spreads its first buzz
// over the bidding window and past it, as the reference tower player finds a route early, late or not in time
// (GAMES-20, T223); the two levels below keep the same spread after their longer delay, so they stay weaker.
const bidSpread = levelTable({
  beginner: 425000,
  easy: 425000,
  normal: 425000,
  hard: 6000,
  expert: 6000,
});
// One misread target in this many declarations, 0 for never: the declared limit then runs one move long.
const misreadOdds = levelTable({ beginner: 2, easy: 4, normal: 0, hard: 0, expert: 0 });

type Stacks = string[][];

/** One way to reach the target: the moves the shortest route takes. */
interface Move {
  from: number;
  to: number;
  count: number;
  flip: boolean;
}

interface Goal {
  value: number;
  floors: number;
}

interface Aim extends Goal {
  route: Move[];
}

/** A declared move limit and the points it stakes. */
interface Bid {
  id: string;
  limit: number;
  bonus: number;
}

export interface TowerSeat {
  id: string;
  name: string;
  bot: boolean;
  botDifficulty?: string | undefined;
  score: number;
  left?: boolean;
}

export interface TowerResult extends LegacyResult {
  ranking: string[];
  pieces?: Record<string, number>;
}

export interface TowerState {
  phase: 'bid' | 'declare' | 'build' | 'finished';
  round: number;
  turn: number;
  seats: number;
  players: TowerSeat[];
  rng: RngState;
  difficulty: string;
  botDifficulty: string;
  stacks: Stacks;
  log: string[];
  /** Seat ids with a final place, best first. */
  placed: string[];
  /** Seat ids that left, in the order they left. */
  gone: string[];
  aim?: Aim;
  /** `value:floors` of the last target, so the next one differs. */
  lastAim?: string;
  bids: Bid[];
  /** Seats that used their buzzer this bidding. */
  attempted: string[];
  /** Seats that asked to void the problem before any bid. */
  skipped: string[];
  declarer?: string;
  builder?: Bid;
  cut?: { from: number; count: number };
  reverse: boolean;
  movesUsed: number;
  overtime?: boolean;
  /** Bidding time left when the buzzer was pressed. */
  remaining?: number;
  dueAt: number;
  /** Per seat, how much later a computer seat reaches the opening buzzer. */
  pace: Record<string, number>;
  botStart?: number;
  botAt?: number;
  result?: TowerResult;
}

export interface TowerOptions {
  difficulty?: string;
  botDifficulty?: string;
}

export type TowerView = Record<string, unknown>;

type Rejection = string | false;
type Outcome = true | Rejection;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function evaluate(stack: readonly string[]): number | null {
  const [first, ...rest] = stack;
  if (first === undefined || !/^\d+$/.test(first)) return null;
  let total = 0;
  let product = Number(first);
  for (const token of rest) {
    const [operator, ...digits] = token;
    if (operator !== '+' && operator !== '−' && operator !== '×') return null;
    const value = Number(digits.join(''));
    if (operator === '×') product *= value;
    else {
      total += product;
      product = operator === '−' ? -value : value;
    }
  }
  return total + product;
}

/** The stacks after the move, or null when it is not a legal move. `move` is untrusted input. */
function stackMove(stacks: Stacks, move: Record<string, unknown>): Stacks | null {
  const { from, to, count } = move;
  const flip = move.flip ?? false;
  if (
    typeof from !== 'number' ||
    typeof to !== 'number' ||
    typeof count !== 'number' ||
    ![from, to, count].every(Number.isInteger) ||
    typeof flip !== 'boolean'
  ) {
    return null;
  }
  const source = stacks[from];
  if (!source || !stacks[to] || count < 1 || count > source.length) return null;
  if (from === to && (!flip || count < 2)) return null;
  const next = stacks.map((stack) => stack.slice());
  const top = required(next[from], 'source stack').splice(0, count);
  if (flip) top.reverse();
  required(next[to], 'target stack').unshift(...top);
  return next;
}

function possibleMoves(stacks: Stacks): Move[] {
  const moves: Move[] = [];
  stacks.forEach((stack, from) => {
    for (let count = 1; count <= stack.length; count += 1) {
      for (let to = 0; to < stacks.length; to += 1) {
        if (from !== to) moves.push({ from, to, count, flip: false });
        if (count > 1) moves.push({ from, to, count, flip: true });
      }
    }
  });
  return moves;
}

function goals(stacks: Stacks): Goal[] {
  return stacks.flatMap((stack) => {
    const value = evaluate(stack);
    if (stack.length < 2 || value === null || !Number.isInteger(value) || Math.abs(value) > 99) {
      return [];
    }
    return [{ value, floors: stack.length }];
  });
}

const stackKey = (stacks: Stacks): string => stacks.map((stack) => stack.join(',')).join('|');
const goalKey = (goal: Goal): string => `${String(goal.value)}:${String(goal.floors)}`;

/** The legacy `random.pick`: one step of the generator even when the list is empty (then undefined). */
function pickOrNone<T>(rng: RngState, values: readonly T[]): T | undefined {
  return values[int(rng, 0, values.length - 1)];
}

/** How many times a goal is drawn again when no level of the step's range finds a new one. */
const GOAL_DRAWS = 8;

/**
 * One breadth-first search, capped at 125 states a level, that lists the goals first reached at each depth of the
 * step's range. The first two levels are never cut (at most 67 moves from the eight blocks), so a goal first seen at
 * depth 3 or more is no nearer than three moves: the range's minimum is exact. The route that found it bounds its
 * shortest from above, and the range's maximum bounds that route.
 */
function searchGoals(game: TowerState, low: number, high: number): Aim[][] {
  const visited = new Set([stackKey(game.stacks)]);
  const knownGoals = new Set(goals(game.stacks).map(goalKey));
  let frontier: { stacks: Stacks; route: Move[] }[] = [{ stacks: game.stacks, route: [] }];
  const levels: Aim[][] = [];
  for (let depth = 1; depth <= high; depth += 1) {
    const found: Aim[] = [];
    const next: { stacks: Stacks; route: Move[] }[] = [];
    for (const state of frontier) {
      for (const move of shuffle(game.rng, possibleMoves(state.stacks))) {
        const stacks = stackMove(state.stacks, { ...move });
        if (!stacks) continue;
        const key = stackKey(stacks);
        if (visited.has(key)) continue;
        visited.add(key);
        const route = [...state.route, move];
        for (const goal of goals(stacks)) {
          const code = goalKey(goal);
          if (knownGoals.has(code)) continue;
          knownGoals.add(code);
          found.push({ ...goal, route });
        }
        if (next.length < 125 && depth < high) next.push({ stacks, route });
      }
    }
    if (depth >= low) levels.push(found);
    if (!next.length) break;
    frontier = next;
  }
  return levels;
}

/** A goal whose shortest route lies in the step's range (GAMES-10): a level of the range, then a goal of that level. */
function makeGoal(game: TowerState): Aim | null {
  const depth = levelValues('equation-tower', game.difficulty).depth as
    number | readonly [number, number];
  const [low, high] = typeof depth === 'number' ? [depth, depth] : depth;
  for (let draw = 0; draw < GOAL_DRAWS; draw += 1) {
    const levels = searchGoals(game, low, high)
      .map((found) => found.filter((goal) => goalKey(goal) !== game.lastAim))
      .filter((found) => found.length > 0);
    const level = pickOrNone(game.rng, levels);
    const goal = level && pickOrNone(game.rng, level);
    if (goal) return goal;
  }
  return null;
}

function initialStacks(rng: RngState): Stacks {
  const phase = int(rng, 0, 1);
  return [
    [String(int(rng, 2, 5)), `×${String(int(rng, 2, 3))}`],
    [String(int(rng, 1, 4)), `+${String(int(rng, 2, 5))}`],
    [String(int(rng, 4, 7)), `−${String(int(rng, 1, 4))}`],
    phase ? ['+3', '+2'] : ['×2', '−1'],
    [],
  ];
}

const bidDelay = (game: TowerState): number => botBidDelay[botLevel(undefined, game.botDifficulty)];

// Players still playing: not gone, and not yet given a final place (the first to 7 and anyone above a tie for last).
const competing = (game: TowerState, player: TowerSeat): boolean =>
  !player.left && !game.placed.includes(player.id);
const rivals = (game: TowerState): TowerSeat[] =>
  game.players.filter((player) => competing(game, player));
const seatById = (game: TowerState, id: string | undefined): TowerSeat | undefined =>
  game.players.find((player) => player.id === id);
const phaseOf = (game: TowerState): TowerState['phase'] => game.phase;
const lastBid = (game: TowerState): Bid | undefined => game.bids.at(-1);

function create(
  options: TowerOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): TowerState {
  const rng = createRng(seed);
  const difficulty = options.difficulty ?? 'normal';
  const game: TowerState = {
    phase: 'bid',
    round: 0,
    turn: 0,
    seats: seats.length,
    players: seats.map(({ name, bot, botDifficulty }, index) => ({
      id: seatId(index),
      name,
      bot,
      botDifficulty,
      score: 0,
    })),
    rng,
    difficulty,
    botDifficulty: options.botDifficulty ?? options.difficulty ?? 'normal',
    stacks: initialStacks(rng),
    log: [],
    placed: [],
    gone: [],
    bids: [],
    attempted: [],
    skipped: [],
    reverse: false,
    movesUsed: 0,
    dueAt: now,
    pace: {},
  };
  openRound(game, now);
  return game;
}

// Somebody reached 7: fix the places above last. A tie for last keeps only the tied players in overtime to 7.
function placeAbove(game: TowerState, champion: TowerSeat): boolean {
  const rest = rivals(game)
    .filter((player) => player !== champion)
    .sort((a, b) => b.score - a.score);
  const tied = rest.filter((player) => player.score === rest.at(-1)?.score);
  const overtime = tied.length > 1;
  game.placed.push(
    champion.id,
    ...rest.slice(0, overtime ? rest.length - tied.length : rest.length).map((player) => player.id),
  );
  if (overtime) {
    game.overtime = true;
    game.log.push(
      `최하위 동점 · ${tied.map((player) => player.name).join(', ')}의 ${String(TARGET)}점 선취 연장전`,
    );
  }
  return overtime;
}

function openRound(game: TowerState, now: Millis): void {
  const champion = rivals(game).find((player) => player.score >= TARGET);
  if (champion && !placeAbove(game, champion)) {
    finish(game);
    return;
  }
  const aim = makeGoal(game);
  if (!aim) {
    finish(game);
    return;
  }
  game.aim = aim;
  game.lastAim = goalKey(aim);
  game.phase = 'bid';
  game.round += 1;
  game.turn += 1;
  game.bids = [];
  game.attempted = [];
  game.skipped = [];
  delete game.declarer;
  delete game.builder;
  delete game.cut;
  game.reverse = false;
  game.movesUsed = 0;
  game.dueAt = now + BID_TIME;
  game.pace = Object.fromEntries(
    game.players.map((player) => [
      player.id,
      int(game.rng, 0, bidSpread[botLevel(player, game.botDifficulty)]),
    ]),
  );
  scheduleBots(game, now, bidDelay(game) + int(game.rng, 0, 3000));
}

// Best to worst: fixed places, then the remaining players by score (seat order on ties), then whoever left, latest first.
function finish(game: TowerState): void {
  game.phase = 'finished';
  game.turn += 1;
  const stay = [
    ...game.placed,
    ...rivals(game)
      .sort((a, b) => b.score - a.score)
      .map((player) => player.id),
  ];
  const first = seatById(game, stay[0]);
  const cleared = first !== undefined && first.score >= TARGET;
  game.result = {
    scores: Object.fromEntries(
      game.players.map((player) => {
        const place = stay.indexOf(player.id);
        const score =
          place < 0
            ? 0
            : stay.length > 1
              ? 1 - place / (stay.length - 1)
              : Number(cleared || game.seats > 1);
        return [player.id, score];
      }),
    ),
    messages: Object.fromEntries(
      game.players.map(({ id, score }) => [id, `수식의 탑 ${String(score)}점`]),
    ),
    ranking: [...stay, ...[...game.gone].reverse()],
    ...(cleared && { pieces: { [first.id]: PRIZE } }),
  };
}

// Ends the bidding once nobody can still bid: everyone answered, 1 move cannot be undercut, or all asked to void the problem.
function closeBids(game: TowerState, now: Millis): boolean {
  const best = lastBid(game);
  const done = (player: TowerSeat): boolean =>
    game.attempted.includes(player.id) || (!best && game.skipped.includes(player.id));
  if (best?.limit !== 1 && !rivals(game).every(done)) return false;
  startBuild(game, now);
  return true;
}

function returnFromBuzzer(game: TowerState, now: Millis, accept: boolean): void {
  if (closeBids(game, now)) return;
  const first = accept && game.bids.length === 1;
  game.dueAt = first ? now + COUNTER_TIME : (game.remaining ?? 0) + now;
  game.phase = 'bid';
  game.turn += 1;
  delete game.declarer;
  scheduleBots(
    game,
    now,
    bidDelay(game) * (game.bids.length ? 0.3 : 0.75) + int(game.rng, 0, 3500),
  );
}

function startBuild(game: TowerState, now: Millis): void {
  const best = lastBid(game);
  if (!best) {
    delete game.builder;
    game.log.push(`${String(game.round)}라운드 · 선언 없음`);
    openRound(game, now);
    return;
  }
  game.builder = { ...best };
  game.phase = 'build';
  game.turn += 1;
  game.movesUsed = 0;
  game.dueAt = now + TURN_TIME;
  scheduleBots(game, now, 2900);
}

function settleBuild(game: TowerState, now: Millis, success: boolean): void {
  const { id, bonus } = required(game.builder, 'builder');
  const player = seatById(game, id);
  if (player) player.score += success ? bonus : -bonus;
  game.log.push(
    `${String(game.round)}라운드 · ${player?.name ?? '퇴장'} · ${success ? '성공 +' : '실패 −'}${String(bonus)}`,
  );
  openRound(game, now);
}

/** Applies a move to the state in place: true, a refusal reason, or false for the legacy silent refusal. */
function play(game: TowerState, id: string, data: unknown, now: Millis): Outcome {
  const player = seatById(game, id);
  if (!player || !competing(game, player) || !data || game.result) return false;
  const move = isRecord(data) ? data : {};
  if (game.phase === 'bid') {
    if (game.attempted.includes(id) || lastBid(game)?.limit === 1) {
      return '이번 라운드에는 더 낮은 횟수를 선언할 수 없어요.';
    }
    if (move.type === 'skip') {
      // Before any bid this only asks to void the problem; in the undercut window it gives up the one chance.
      const waived = game.bids.length ? game.attempted : game.skipped;
      if (waived.includes(id)) return '이미 이번 문제를 건너뛰기로 했어요.';
      waived.push(id);
      closeBids(game, now);
      return true;
    }
    if (move.type !== 'buzz') return false;
    game.attempted.push(id);
    game.phase = 'declare';
    game.turn += 1;
    game.declarer = id;
    game.remaining = Math.max(0, game.dueAt - now);
    game.dueAt = now + DECLARE_TIME;
    scheduleBots(game, now, 1000);
    return true;
  }
  if (game.phase === 'declare') {
    if (move.type !== 'limit' || game.declarer !== id) return false;
    const best = lastBid(game);
    const limit = best ? best.limit - 1 : 14;
    const declared = move.limit;
    if (
      typeof declared !== 'number' ||
      !Number.isInteger(declared) ||
      declared < 1 ||
      declared > limit
    ) {
      return `1~${String(limit)}회 사이의 정수를 선언해 주세요.`;
    }
    game.bids.push({ id, limit: declared, bonus: best ? 2 : 1 });
    game.log.push(`${player.name} · ${String(declared)}회 선언`);
    returnFromBuzzer(game, now, true);
    return true;
  }
  const builder = game.builder;
  if (game.phase !== 'build' || builder?.id !== id) return false;
  if (move.type === 'pass') {
    settleBuild(game, now, false);
    return true;
  }
  if (move.type === 'select') {
    const { from, count } = move;
    const source = typeof from === 'number' ? game.stacks[from] : undefined;
    if (
      typeof from !== 'number' ||
      typeof count !== 'number' ||
      !Number.isInteger(from) ||
      !Number.isInteger(count) ||
      count <= 0 ||
      !source ||
      count > source.length
    ) {
      return '옮길 탑과 그 탑에 있는 층수를 골라 주세요.';
    }
    game.cut = { from, count };
    game.reverse = false;
    return true;
  }
  if (move.type === 'reverse') {
    if (!game.cut || game.cut.count < 2) return '두 층 이상을 선택하면 순서를 뒤집을 수 있어요.';
    game.reverse = !game.reverse;
    return true;
  }
  const stackAction =
    move.type === 'stack'
      ? move
      : move.type === 'place' && game.cut
        ? { ...game.cut, to: move.to, flip: game.reverse }
        : null;
  if (!stackAction) return '옮길 층을 고른 뒤 다른 탑에 놓아 주세요.';
  const next = stackMove(game.stacks, stackAction);
  if (!next) return '선택한 층을 놓을 다른 탑을 골라 주세요.';
  game.stacks = next;
  game.turn += 1;
  game.movesUsed += 1;
  delete game.cut;
  game.reverse = false;
  if (game.movesUsed === builder.limit) {
    const aim = required(game.aim, 'target');
    settleBuild(
      game,
      now,
      next.some((stack) => stack.length === aim.floors && evaluate(stack) === aim.value),
    );
  }
  return true;
}

// Bots race for the opening bid at slightly different moments so the same seat does not always buzz first.
const bidTimeFor = (game: TowerState, player: TowerSeat): number =>
  (botDueAt(game, player) ?? Number.NaN) + (game.bids.length ? 0 : (game.pace[player.id] ?? 0));

function bidder(game: TowerState): TowerSeat | undefined {
  return rivals(game)
    .filter((player) => player.bot && !game.attempted.includes(player.id))
    .sort((a, b) => bidTimeFor(game, a) - bidTimeFor(game, b))[0];
}

function advance(game: TowerState, now: Millis): void {
  while (!game.result) {
    const aim = required(game.aim, 'target');
    if (game.phase === 'bid') {
      const player = bidder(game);
      const beaten = (lastBid(game)?.limit ?? Number.POSITIVE_INFINITY) <= aim.route.length;
      const at = player ? bidTimeFor(game, player) : undefined;
      if (player && at !== undefined && at <= now && at < game.dueAt) {
        play(game, player.id, { type: beaten ? 'skip' : 'buzz' }, at);
      } else if (game.dueAt <= now) startBuild(game, game.dueAt);
      else break;
    } else if (game.phase === 'declare') {
      const player = seatById(game, game.declarer);
      const at = player ? botDueAt(game, player) : undefined;
      if (player?.bot && at !== undefined && at <= now) {
        const maximum = (lastBid(game)?.limit ?? 15) - 1;
        const baseline = aim.route.length;
        const odds = misreadOdds[botLevel(player, game.botDifficulty)];
        const misread = odds > 0 && int(game.rng, 0, odds - 1) === 0;
        const limit = Math.min(maximum, baseline + Number(misread));
        play(game, player.id, { type: 'limit', limit }, at);
      } else if (game.dueAt <= now) returnFromBuzzer(game, game.dueAt, false);
      else break;
    } else if (game.phase === 'build') {
      const player = seatById(game, game.builder?.id);
      const at = player ? botDueAt(game, player) : undefined;
      if (player?.bot && at !== undefined && at <= now && at < game.dueAt) {
        const step = aim.route[game.movesUsed];
        play(game, player.id, step ? { type: 'stack', ...step } : { type: 'pass' }, at);
        // A move can end the build and open the next round, so the phase is read again.
        if (phaseOf(game) === 'build') scheduleBots(game, at, 1900);
      } else if (game.dueAt <= now) settleBuild(game, game.dueAt, false);
      else break;
    } else break;
  }
}

function leave(game: TowerState, id: string, now: Millis): void {
  const player = seatById(game, id);
  if (!player || player.left || game.result) return;
  player.left = true;
  game.gone.push(id);
  game.placed = game.placed.filter((entry) => entry !== id);
  game.bids = game.bids.filter((bid) => bid.id !== id);
  if (rivals(game).length < 2) finish(game);
  else if (game.phase === 'build' && game.builder?.id === id) settleBuild(game, now, false);
  else if (game.phase === 'declare' && game.declarer === id) returnFromBuzzer(game, now, false);
  else if (game.phase === 'bid') closeBids(game, now);
}

function view(game: TowerState, viewer: Viewer): TowerView {
  const id = viewer === 'spectator' ? undefined : seatId(viewer);
  const { phase, round, players, bids } = game;
  const aim = required(game.aim, 'target');
  const last = lastBid(game);
  const builder = phase === 'build' ? game.builder : undefined;
  const self = seatById(game, id);
  const mine = builder !== undefined && builder.id === id;
  const waiting = phase === 'declare' && game.declarer === id;
  const canBid =
    phase === 'bid' &&
    self !== undefined &&
    competing(game, self) &&
    !game.attempted.includes(id ?? '') &&
    last?.limit !== 1;
  const levels = Math.max(...game.stacks.map((stack) => stack.length));
  const cells: Record<string, unknown>[] = range(levels * game.stacks.length).map((index) => {
    const from = index % game.stacks.length;
    const stack = required(game.stacks[from], 'stack');
    const depth = Math.floor(index / game.stacks.length) - levels + stack.length;
    const value = stack[depth];
    if (!value) return { tone: 'mosaic-void' };
    return {
      text: value,
      tone:
        game.cut?.from === from && depth < game.cut.count
          ? 'mint'
          : /^\d/.test(value)
            ? 'ivory'
            : 'stone',
      ...(mine
        ? {
            ariaLabel: `받침 ${String(from + 1)}의 위에서 ${String(depth + 1)}개 블록 · ${value}`,
            drag: { from, count: depth + 1 },
            ...(depth === 0 ? { drop: { type: 'stack', to: from } } : {}),
          }
        : {}),
    };
  });
  cells.push(
    ...game.stacks.map((_, to) => ({
      text: to + 1,
      detail: '받침',
      tone: 'amber',
      ...(mine
        ? {
            drop: { type: 'stack', to },
            ...(game.cut && (to !== game.cut.from || game.reverse)
              ? { action: { type: 'place', to } }
              : {}),
          }
        : {}),
    })),
  );
  const boards: Record<string, unknown>[] = [
    { label: '공유 수식 작업대', columns: game.stacks.length, style: 'tower-board', cells },
  ];
  // A bid is made and undercut against the limits already announced and the points at stake, and a build is watched against
  // its limit, so this board stays on the table (public/match-view.js `keep`) until the match is over.
  const live = phase !== 'finished';
  boards.push({
    label: '참가자 점수',
    columns: Math.min(players.length, players.length > 8 ? 4 : 2),
    style: 'score-board',
    keep: live,
    cells: players.map((player) => {
      const bid = bids.find((entry) => entry.id === player.id);
      const place = game.result
        ? game.result.ranking.indexOf(player.id)
        : game.placed.indexOf(player.id);
      const building = builder?.id === player.id;
      const state = player.left
        ? '자리 비움'
        : place >= 0
          ? `${String(place + 1)}위 확정`
          : building
            ? `${String(game.movesUsed)}/${String(builder.limit)}회 이동`
            : bid
              ? `${String(bid.limit)}회 선언`
              : phase === 'bid' &&
                  (game.attempted.includes(player.id) ||
                    (!last && game.skipped.includes(player.id)))
                ? '넘김'
                : '';
      return {
        text: player.name,
        detail: `${String(player.score)}점${state && ` · ${state}`}`,
        ...(live &&
          (building || (phase !== 'build' && bid && bid === last)) &&
          !player.left && { tone: 'gold' }),
      };
    }),
  });
  const groups: Record<string, unknown>[] = [];
  if (canBid) {
    groups.push({
      label: '이동 횟수 경쟁',
      controls: [
        {
          label: last ? '더 적은 횟수 버저' : '선언 버저',
          action: { type: 'buzz' },
          detail: last ? '성공 +2 · 실패 −2' : '성공 +1 · 실패 −1',
        },
        last
          ? { label: '더 줄이지 않기', action: { type: 'skip' }, tone: 'muted' }
          : game.skipped.includes(id ?? '')
            ? { label: '넘기기 신청함', detail: '모두 신청하면 무효', disabled: true }
            : {
                label: '이 문제 넘기기',
                detail: '모두 신청하면 무효',
                action: { type: 'skip' },
                tone: 'muted',
              },
      ],
    });
  }
  if (mine) {
    groups.push(
      {
        label: '뒤집을 묶음 고르기',
        style: 'tower-moves',
        controls: game.stacks.flatMap((stack, from) =>
          stack.slice(1).map((_, index) => ({
            label: `받침 ${String(from + 1)} · 위 ${String(index + 2)}개`,
            tone: game.cut?.from === from && game.cut.count === index + 2 ? 'mint' : undefined,
            action: { type: 'select', from, count: index + 2 },
          })),
        ),
      },
      {
        label: `${String(game.movesUsed)} / ${String(builder.limit)}회 이동`,
        style: 'tower-moves',
        controls: [
          ...game.stacks.map((_, to) => ({
            label: `받침 ${String(to + 1)}에 올리기`,
            detail: to === game.cut?.from && game.reverse ? '제자리 뒤집기' : undefined,
            drop: { type: 'stack', to },
            ...(game.cut && (to !== game.cut.from || game.reverse)
              ? { action: { type: 'place', to } }
              : {}),
          })),
          {
            label: game.reverse ? '기존 순서로' : '선택 묶음 뒤집기',
            disabled: !game.cut || game.cut.count < 2,
            action: { type: 'reverse' },
          },
          { label: '이번 시도 포기', action: { type: 'pass' }, tone: 'muted' },
        ],
      },
    );
  }
  const builderName = builder ? seatById(game, builder.id)?.name : undefined;
  const help =
    phase === 'finished'
      ? '책상에 마지막으로 쌓인 탑과 경기 점수입니다.'
      : `목표 ${String(aim.value)} · ${String(aim.floors)}층. ${
          builder
            ? `${String(builderName)}님이 2분 안에 정확히 ${String(builder.limit)}회 이동으로 탑을 완성해야 해요. 위에서 블록까지 고른 뒤 옮기거나 뒤집으세요.`
            : last
              ? `현재 ${String(last.limit)}회 선언. 다른 사람은 2분 안에 한 번만 더 적은 횟수를 부를 수 있어요.`
              : '맨 위가 기호 없는 숫자인 탑을 위에서 아래로 읽어요. 필요한 이동 횟수를 5분 안에 버저로 선언하세요.'
        }`;
  return {
    phase,
    round,
    title: game.overtime ? '수식의 탑 · 최하위 연장전' : '수식의 탑',
    ...(phase === 'finished' ? {} : { dueAt: game.dueAt }),
    help,
    boards,
    groups,
    ...(waiting
      ? {
          entry: {
            label: '필요한 이동 횟수',
            type: 'number',
            min: 1,
            max: last ? last.limit - 1 : 14,
            action: { type: 'limit' },
            field: 'limit',
            submitLabel: '이동 횟수 선언',
          },
        }
      : {}),
    results: [
      ...game.log.slice(-4),
      ...(game.result?.ranking.map(
        (seat, place) => `${String(place + 1)}위 ${String(seatById(game, seat)?.name)}`,
      ) ?? []),
    ],
  };
}

/** When `advance` must run next: the phase's deadline or the next computer seat's move. */
function stepOf(game: TowerState, now: Millis): Step<TowerState> {
  if (game.phase === 'finished') return { state: game, deadline: null };
  const wakes: (number | undefined)[] = [];
  if (game.phase === 'bid') {
    for (const player of rivals(game)) {
      if (player.bot && !game.attempted.includes(player.id)) wakes.push(bidTimeFor(game, player));
    }
  } else {
    const actor = seatById(game, game.phase === 'declare' ? game.declarer : game.builder?.id);
    if (actor?.bot) wakes.push(botDueAt(game, actor));
  }
  return { state: game, deadline: nextAfter(now, [game.dueAt, ...wakes]) };
}

const engine: GameEngine<TowerState, unknown, TowerView, TowerOptions> & {
  result(state: TowerState): ReturnType<typeof resultBySeat>;
} = {
  id: 'equation-tower',
  version: ENGINE_VERSION,
  create(options, seed, seats, now) {
    return stepOf(create(options, seed, seats, now), now);
  },
  act(state, seat, action, now) {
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
  /** The settled result by seat index for the room (the legacy `result` stays keyed by seat id). */
  result: (state) => resultBySeat(state.result, state.seats),
};

export default engine;
