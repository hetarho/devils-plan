// Color Link (컬러 링크), ported from the links match of games/matches/arena.mjs (ARCH-7, ARCH-13).
// Two seats take turns setting coloured pieces on a square board. Instead of placing, a seat may declare the
// board impossible; the last placer must then trace a noncrossing route of the step's length or more for every
// colour. A proof or a failed one wins the round; three round points or five rounds end the match. The board's side,
// the shortest route and the colours on offer come from the level table (GAMES-10), 7×7, six cells and fourteen
// colours at step 5.

import { botDueAt, botLevel, levelTable, scheduleBots, type BotLevel } from '../bots.ts';
import { levelValues, type GameLevel } from '../levels.ts';
import { createRng, int, pick, shuffle, type RngState } from '../rng.ts';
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

export const ENGINE_VERSION = 2;

export type LinkPhase = 'place' | 'lead' | 'proof' | 'finished';

export interface LinkSeat {
  id: string;
  name: string;
  bot: boolean;
  botDifficulty?: BotLevel | undefined;
  /** Round points. */
  score: number;
  left?: boolean;
}

export interface LinkPair {
  label: string;
  tone: string;
  /** Cells of the colour's pieces: none, one, or both ends. */
  ends: number[];
  /** The black X and white Y pairs, only ever set out with the board. */
  fixed?: boolean;
}

/** Routes by colour index (object keys are the index as text). */
export type LinkRoutes = Record<string, number[]>;

export interface LinkPlan {
  /** The game turn the plan was made for. */
  turn: number;
  challenge?: boolean;
  moves?: { color: number; cell: number }[];
  routes?: LinkRoutes;
  strong?: boolean;
}

export interface LinkState {
  rng: RngState;
  /** The board's side, the fewest cells of a route and the colours offered, from the level table. */
  size: number;
  reach: number;
  colours: number;
  difficulty?: GameLevel | undefined;
  botDifficulty?: BotLevel | undefined;
  botWait: number;
  botStart?: number;
  botAt?: number;
  phase: LinkPhase;
  round: number;
  turn: number;
  seats: LinkSeat[];
  log: string[];
  /** Keys of the fixed-pair layouts already used, so no round repeats a board. */
  boards: string[];
  /** How many fixed pairs each round's board starts with. */
  presets: number[];
  pairs: LinkPair[];
  /** The seat index placing (or choosing the lead). */
  active: number;
  lastPlayer?: number | undefined;
  prover?: number | undefined;
  challenger?: number | undefined;
  /** Pieces the active seat must place this turn. */
  needed: number;
  /** Colours placed this turn. */
  used: number[];
  /** The route being traced in a proof. */
  route: { color: number; cells: number[] } | null;
  /** Proven routes by colour. */
  paths: LinkRoutes;
  /** Colours whose second end was set by a proof route. */
  mates: number[];
  plan?: LinkPlan | undefined;
  /** A bot's routes for the board it handed over, kept for its own proof. */
  proof?: { key: string; routes: LinkRoutes };
  /** The previous round's board, shown while the loser chooses the lead. */
  last?: { pairs: LinkPair[]; paths: LinkRoutes };
  dueAt?: number;
  result?: LegacyResult;
}

export interface LinkOptions {
  difficulty?: GameLevel;
  botDifficulty?: BotLevel;
  /** Calibration lets the first seat place first in round one. */
  leadSeated?: boolean;
}

export type LinkView = Record<string, unknown>;

// Up to fourteen colors lettered A to N, two pieces each. The black X and white Y pairs are only ever set out with the board.
const LETTERS = 'ABCDEFGHIJKLMN';
const tones = Array.from(LETTERS.toLowerCase(), (letter) => 'link-' + letter);

/** The cells of one board side, counted once per side. */
interface Grid {
  size: number;
  cellCount: number;
  near: number[][];
  rimCells: number[];
}

const grids = new Map<number, Grid>();
function gridOf(size: number): Grid {
  const cached = grids.get(size);
  if (cached) return cached;
  const cellCount = size ** 2;
  const grid: Grid = {
    size,
    cellCount,
    near: range(cellCount).map((cell) =>
      [
        cell - size,
        cell + size,
        ...(cell % size ? [cell - 1] : []),
        ...(cell % size < size - 1 ? [cell + 1] : []),
      ].filter((next) => next >= 0 && next < cellCount),
    ),
    rimCells: [
      ...range(size),
      ...range(size - 1).map((row) => (row + 2) * size - 1),
      ...range(size - 1).map((step) => cellCount - 2 - step),
      ...range(size - 2).map((step) => (size - 2 - step) * size),
    ],
  };
  grids.set(size, grid);
  return grid;
}
const nearOf = (grid: Grid, cell: number): number[] => grid.near[cell] ?? [];
const gapOf = (grid: Grid, a: number, b: number) =>
  Math.abs((a % grid.size) - (b % grid.size)) +
  Math.abs(Math.floor(a / grid.size) - Math.floor(b / grid.size));
const gridAt = (game: Pick<LinkState, 'size'>): Grid => gridOf(game.size);
const placeTime = 180000;
const proofTime = 300000;

// The table's bot wait, shared with the other arena matches (games/matches/arena.mjs).
const botWait = levelTable({ beginner: 3800, easy: 2800, normal: 1550, hard: 850, expert: 600 });
// Chances in a hundred that a bot skips its challenge, places loose pieces, or ignores its strong plans.
const lapses = {
  challenge: levelTable({ beginner: 60, easy: 35, normal: 10, hard: 0, expert: 0 }),
  loose: levelTable({ beginner: 36, easy: 20, normal: 17, hard: 0, expert: 0 }),
  weak: levelTable({ beginner: 100, easy: 100, normal: 50, hard: 0, expert: 0 }),
};

const action = (label: string, type: string, data: Record<string, unknown> = {}) => ({
  label,
  action: { type, ...data },
});
const format = (seat: LinkSeat) => `${seat.name}${seat.bot ? ' (봇)' : ''}`;
const at = <T>(values: readonly T[], index: number): T => {
  const value = values[index];
  if (value === undefined) throw new RangeError(`no entry ${String(index)}`);
  return value;
};
const last = <T>(values: readonly T[]): T => at(values, values.length - 1);
const isIndex = (index: unknown, length: number): index is number =>
  Number.isInteger(index) && (index as number) >= 0 && (index as number) < length;
const pairOf = (game: LinkState, color: number): LinkPair => {
  const pair = game.pairs[color];
  if (!pair) throw new Error(`unknown link colour ${String(color)}`);
  return pair;
};
const seatAt = (game: LinkState, index: number | undefined): LinkSeat => {
  const seat = index === undefined ? undefined : game.seats[index];
  if (!seat) throw new Error(`no link seat ${String(index)}`);
  return seat;
};

interface Job {
  color: number;
  start: number;
  goal: number | undefined;
}

// Looks for one way to join every color: a pair needs `reach` or more cells end to end, a lone piece `reach` cells
// ending where its partner would go. Only the tightest routes are tried, so "no routes" is exact unless the node
// budget ran out (unsure).
function solve(
  { size, reach }: Pick<LinkState, 'size' | 'reach'>,
  pairs: readonly (readonly number[])[],
  budget: number,
): {
  routes?: LinkRoutes;
  unsure?: boolean;
} {
  const grid = gridOf(size);
  const { cellCount } = grid;
  const gap = (a: number, b: number) => gapOf(grid, a, b);
  const around = (cell: number) => nearOf(grid, cell);
  const blocked = new Uint8Array(cellCount);
  for (const ends of pairs) for (const cell of ends) blocked[cell] = 1;
  const span = (job: Job) => (job.goal === undefined ? 0 : gap(job.start, job.goal));
  const jobs: Job[] = pairs
    .flatMap((ends, color) => (ends.length ? [{ color, start: at(ends, 0), goal: ends[1] }] : []))
    .sort((a, b) => span(b) - span(a));
  const routes: LinkRoutes = {};
  const zone = new Int8Array(cellCount);
  let nodes = 0;
  // Two pairs whose ends alternate around the rim can never be joined without crossing.
  const rim = grid.rimCells.flatMap((cell) => {
    const color = pairs.findIndex((ends) => ends.length === 2 && ends.includes(cell));
    return color < 0 ? [] : [color];
  });
  const open: number[] = [];
  for (const color of rim.filter((color) => rim.indexOf(color) !== rim.lastIndexOf(color))) {
    if (open.at(-1) === color) open.pop();
    else if (open.includes(color)) return {};
    else open.push(color);
  }

  const zoneOf = (cell: number) => zone[cell] ?? -1;

  function fits(index: number, path?: number[]): boolean {
    const sizes: number[] = [];
    zone.fill(-1);
    for (let cell = 0; cell < zone.length; cell += 1) {
      if (blocked[cell] || zoneOf(cell) >= 0) continue;
      const stack = [cell];
      zone[cell] = sizes.length;
      let count = 0;
      while (stack.length) {
        count += 1;
        for (const next of around(at(stack.splice(-1), 0))) {
          if (!blocked[next] && zoneOf(next) < 0) {
            zone[next] = sizes.length;
            stack.push(next);
          }
        }
      }
      sizes.push(count);
    }
    const load = sizes.map(() => 0);
    for (let job = index; job < jobs.length; job += 1) {
      const { start, goal } = at(jobs, job);
      const head = job === index && path ? last(path) : start;
      const length = job === index && path ? path.length : 1;
      const need =
        goal === undefined ? reach - length : Math.max(reach - 1 - length, gap(head, goal) - 1);
      if (need <= 0) continue;
      const zones = [...new Set(around(head).map(zoneOf))].filter(
        (id) =>
          id >= 0 &&
          (sizes[id] ?? 0) >= need &&
          (goal === undefined || around(goal).some((cell) => zoneOf(cell) === id)),
      );
      if (!zones.length) return false;
      if (zones.length === 1) {
        const only = at(zones, 0);
        load[only] = (load[only] ?? 0) + need;
        if ((load[only] ?? 0) > (sizes[only] ?? 0)) return false;
      }
    }
    return true;
  }

  function extend(index: number, path: number[], limit: number): boolean {
    if (++nodes > budget) return false;
    const { color, goal } = at(jobs, index);
    const head = last(path);
    const length = path.length;
    if (
      goal === undefined ? length === reach : length >= reach - 1 && around(head).includes(goal)
    ) {
      routes[color] = goal === undefined ? [...path] : [...path, goal];
      const following = jobs[index + 1];
      if (!following || (fits(index + 1) && extend(index + 1, [following.start], Infinity))) {
        return true;
      }
      Reflect.deleteProperty(routes, color);
      return false;
    }
    const room = (cell: number) => around(cell).filter((next) => !blocked[next]).length;
    const options = around(head)
      .filter((cell) => !blocked[cell])
      .sort((a, b) => (goal === undefined ? 0 : gap(a, goal) - gap(b, goal)) || room(a) - room(b));
    for (const cell of options) {
      let cap = limit;
      if (goal !== undefined) {
        // A route brushing its own earlier cells could be shortened, unless the shortcut would leave fewer than
        // `reach` cells.
        for (let step = 0; step < length - 2; step += 1) {
          if (around(cell).includes(at(path, step))) {
            cap = Math.min(cap, step > reach - 3 ? 0 : reach - 2 + length - step);
          }
        }
        if (length + 1 + gap(cell, goal) > cap) continue;
      }
      blocked[cell] = 1;
      path.push(cell);
      if (fits(index, path) && extend(index, path, cap)) return true;
      path.pop();
      blocked[cell] = 0;
      if (nodes > budget) return false;
    }
    return false;
  }

  const first = jobs[0];
  if (!first || (fits(0) && extend(0, [first.start], Infinity))) return { routes };
  return { unsure: nodes > budget };
}

// One more route of the shortest length that fits into the cells nobody needs yet.
function spareRoute(
  { size, reach }: Pick<LinkState, 'size' | 'reach'>,
  busy: Set<number>,
  rng: RngState,
): number[] | undefined {
  const grid = gridOf(size);
  const walk = (path: number[]): number[] | undefined => {
    if (path.length === reach) return path;
    const steps = nearOf(grid, last(path)).filter(
      (cell) => !busy.has(cell) && !path.includes(cell),
    );
    const room = (cell: number) =>
      nearOf(grid, cell).filter((next) => !busy.has(next) && !path.includes(next)).length;
    for (const cell of steps.sort((a, b) => room(a) - room(b))) {
      const found = walk([...path, cell]);
      if (found) return found;
    }
    return undefined;
  };
  for (const cell of shuffle(
    rng,
    range(grid.cellCount).filter((start) => !busy.has(start)),
  )) {
    const found = walk([cell]);
    if (found) return found;
  }
  return undefined;
}

// Rough end-game count. A safe turn closes two lone pieces, closes one and opens one, or opens two; whoever faces
// one lone piece and no room is out of safe turns. Working that back gives this parity for the player about to move.
const stuck = (singles: number, rooms: number) => ((singles - 1) / 2 + rooms) % 2 === 0;

/** The most colours the table can offer: twice the board's side, up to the fourteen lettered ones. */
export const coloursOf = (size: number): number => Math.min(tones.length, 2 * size);

const TRIES = 60;

/**
 * Sets `count` fixed pairs on the board: pairs at a gap of 2 to the board's side, a layout `used` does not hold yet
 * and a board that can still be joined. Gives the pairs, or undefined when none of the tries found one.
 */
export function dealFixed(
  rules: Pick<LinkState, 'size' | 'reach'>,
  rng: RngState,
  count: number,
  used: readonly string[],
): number[][] | undefined {
  const grid = gridOf(rules.size);
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    const cells = shuffle(rng, range(grid.cellCount));
    const ends = range(count).map((index) => cells.slice(index * 2, index * 2 + 2));
    if (
      ends.every((pair) => {
        const apart = gapOf(grid, at(pair, 0), at(pair, 1));
        return apart >= 2 && apart <= rules.size;
      }) &&
      !used.includes(JSON.stringify(ends)) &&
      solve(rules, ends, 20000).routes
    ) {
      return ends;
    }
  }
  return undefined;
}

function newBoard(game: LinkState): void {
  game.round += 1;
  game.pairs = [
    ...tones
      .slice(0, game.colours)
      .map((tone, index) => ({ label: LETTERS[index] ?? '', tone, ends: [] })),
    { label: 'X', tone: 'dark', ends: [], fixed: true },
    { label: 'Y', tone: 'paper', ends: [], fixed: true },
  ];
  // Each round gets its own board: none, one or both of the fixed pairs are already standing on it.
  const ends = dealFixed(game, game.rng, game.presets[game.round - 1] ?? 0, game.boards);
  if (ends) {
    ends.forEach((pair, index) => {
      pairOf(game, game.colours + index).ends = pair;
    });
    game.boards.push(JSON.stringify(ends));
  }
  game.lastPlayer = undefined;
  game.prover = undefined;
  game.needed = 1;
  game.used = [];
  game.route = null;
  game.paths = {};
  game.mates = [];
  game.plan = undefined;
}

function placeRound(game: LinkState, now: Millis, starter: number): void {
  game.turn += 1;
  game.phase = 'place';
  game.active = starter;
  game.dueAt = now + placeTime;
  scheduleBots(game, now, game.botWait);
}

const tileAt = (game: LinkState, position: number) =>
  game.pairs.findIndex((pair) => pair.ends.includes(position));
const traceAt = (game: LinkState, position: number) =>
  Object.entries(game.paths).find(([, path]) => path.includes(position))?.[0];
const validCell = (game: LinkState, cell: unknown): cell is number =>
  isIndex(cell, gridAt(game).cellCount);
const eligible = (game: LinkState) =>
  game.pairs.flatMap((pair, color) => (pair.ends.length && !game.paths[color] ? [color] : []));
const boardKey = (game: LinkState) => JSON.stringify(game.pairs.map((pair) => pair.ends));

// Final result: seats listed best first, anyone who walked out last with no score.
function settle(
  game: LinkState,
  order: LinkSeat[],
  value: (seat: LinkSeat) => number,
  label: (seat: LinkSeat) => string,
): void {
  const high = Math.max(...game.seats.map(value));
  game.result = {
    scores: Object.fromEntries(
      game.seats.map((seat) => [seat.id, high > 0 ? value(seat) / high : 0.5]),
    ),
    messages: Object.fromEntries(game.seats.map((seat) => [seat.id, label(seat)])),
    ranking: order.map((seat) => seat.id),
  };
  game.phase = 'finished';
  delete game.dueAt;
  game.turn += 1;
  for (const seat of order) if (seat.left) game.result.scores[seat.id] = 0;
}

function finishRound(
  game: LinkState,
  winner: number | undefined,
  reason: string,
  now: Millis,
): void {
  game.log.push(reason);
  const won = winner === undefined ? undefined : game.seats[winner];
  if (won) won.score += 1;
  if (game.seats.length === 1 || game.round >= 5 || (won?.score ?? 0) >= 3) {
    settle(
      game,
      [...game.seats].sort((a, b) => b.score - a.score),
      (seat) => seat.score,
      (seat) => `승점 ${String(seat.score)}점`,
    );
  } else {
    // The loser of the round sees the next board before choosing who places first.
    game.last = { pairs: game.pairs, paths: game.paths };
    newBoard(game);
    game.phase = 'lead';
    game.active = Number(!winner);
    game.turn += 1;
    game.dueAt = now + placeTime;
    scheduleBots(game, now, game.botWait);
  }
}

function startProof(game: LinkState, now: Millis): void {
  game.phase = 'proof';
  game.challenger = game.active;
  game.prover = game.lastPlayer;
  game.turn += 1;
  game.dueAt = now + proofTime;
  scheduleBots(game, now, game.botWait * 3);
}

function validTrace(
  game: LinkState,
  color: number,
  path: readonly number[],
  cell: unknown,
): boolean {
  if (
    !validCell(game, cell) ||
    !nearOf(gridAt(game), last(path)).includes(cell) ||
    path.includes(cell) ||
    traceAt(game, cell) !== undefined
  ) {
    return false;
  }
  const pair = pairOf(game, color);
  const onBoard = tileAt(game, cell);
  if (onBoard === -1) return true;
  return onBoard === color && cell === pair.ends[1] && path.length >= game.reach - 1;
}

function keepRoute(game: LinkState, color: number, cells: number[]): void {
  game.paths[color] = cells;
  const pair = pairOf(game, color);
  if (pair.ends.length === 1) {
    pair.ends.push(last(cells));
    game.mates.push(color);
  }
}

function preserveTrace(game: LinkState, now: Millis): void {
  const { route } = game;
  if (!route) return;
  keepRoute(game, route.color, route.cells);
  game.route = null;
  if (!eligible(game).length) finishRound(game, game.prover, '모든 색의 연결을 증명했어요.', now);
}

// A bot turn: declare when the board cannot be joined, otherwise place pieces that keep its own solution alive.
function botPlan(game: LinkState, seat: LinkSeat): Omit<LinkPlan, 'turn'> {
  const level = botLevel(seat, game.botDifficulty);
  const lapse = (odds: Record<BotLevel, number>) => int(game.rng, 1, 100) <= odds[level];
  // Hard has no lapse left, so expert keeps its rule and differs by timing (`botWait`).
  const ends = game.pairs.map((pair) => pair.ends);
  const { cellCount } = gridAt(game);
  const open = range(cellCount).filter((cell) => tileAt(game, cell) === -1);
  const palette = range(game.colours).filter((color) => (ends[color]?.length ?? 0) < 2);
  const { routes } = solve(game, ends, 60000);
  if (
    game.lastPlayer !== undefined &&
    (!open.length || !palette.length || (!routes && !lapse(lapses.challenge)))
  ) {
    return { challenge: true };
  }
  const loose = () => {
    const cells = shuffle(game.rng, open);
    return shuffle(game.rng, palette)
      .slice(0, game.needed)
      .map((color, index) => ({ color, cell: at(cells, index) }));
  };
  if (!routes || lapse(lapses.loose)) return { moves: loose() };
  const singles = palette.filter((color) => ends[color]?.length === 1);
  const fresh = palette.filter((color) => !ends[color]?.length);
  const plans: { moves: { color: number; cell: number }[]; routes: LinkRoutes; strong: boolean }[] =
    [];
  for (let attempt = 0; attempt < 9; attempt += 1) {
    // Either set a partner where a lone piece's route already ends, or start a new color where a spare route
    // still fits.
    const closing = attempt % (game.needed + 1);
    if (closing > singles.length || game.needed - closing > fresh.length) continue;
    const moves = shuffle(game.rng, singles)
      .slice(0, closing)
      .map((color) => ({ color, cell: last(routes[color] ?? []) }));
    const busy = new Set(
      range(cellCount)
        .filter((cell) => !open.includes(cell))
        .concat(Object.values(routes).flat()),
    );
    const planned: LinkRoutes = { ...routes };
    while (moves.length < game.needed) {
      const path = spareRoute(game, busy, game.rng);
      if (!path) break;
      const color = at(fresh, moves.length - closing);
      moves.push({ color, cell: at(path, 0) });
      planned[color] = path;
      for (const cell of path) busy.add(cell);
    }
    if (moves.length < game.needed) continue;
    let rooms = 0;
    for (
      let path = spareRoute(game, busy, game.rng);
      path && rooms < 8;
      path = spareRoute(game, busy, game.rng)
    ) {
      rooms += 1;
      for (const cell of path) busy.add(cell);
    }
    plans.push({
      moves,
      routes: planned,
      strong: stuck(singles.length + game.needed - 2 * closing, rooms),
    });
  }
  if (plans.length) {
    const strong = plans.filter((option) => option.strong);
    return pick(game.rng, strong.length && !lapse(lapses.weak) ? strong : plans);
  }
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const moves = loose();
    const trial = ends.map((cells) => [...cells]);
    for (const { color, cell } of moves) trial[color]?.push(cell);
    const found = solve(game, trial, 6000);
    if (found.routes) return { moves, routes: found.routes };
  }
  // No safe turn is left: a lone practice bot proves what it has, a duel bot has to hand over a broken board.
  return game.seats.length === 1 && game.lastPlayer !== undefined
    ? { challenge: true }
    : { moves: loose() };
}

interface Input {
  type?: unknown;
  first?: unknown;
  color?: unknown;
  cell?: unknown;
}

const isInput = (value: unknown): value is Input => typeof value === 'object' && value !== null;

/** Applies a move to the state in place: true, a refusal reason, or false for the legacy silent refusal. */
function play(game: LinkState, id: string, move: unknown, now: Millis): true | string | false {
  if (!isInput(move) || game.phase === 'finished') return false;
  const isMine = seatAt(game, game.active).id === id;
  if (game.phase === 'lead' && isMine && move.type === 'lead' && typeof move.first === 'boolean') {
    placeRound(game, now, move.first ? game.active : 1 - game.active);
    return true;
  }
  if (game.phase === 'place' && isMine) {
    if (move.type === 'challenge' && game.lastPlayer !== undefined && !game.used.length) {
      startProof(game, now);
      return true;
    }
    const { color, cell } = move;
    if (
      move.type !== 'place' ||
      !isIndex(color, game.colours) ||
      pairOf(game, color).ends.length >= 2 ||
      !validCell(game, cell) ||
      tileAt(game, cell) !== -1 ||
      game.used.includes(color)
    ) {
      return '이번 차례에 쓰지 않은 색을 골라 비어 있는 칸에 놓아 주세요.';
    }
    pairOf(game, color).ends.push(cell);
    game.used.push(color);
    if (
      game.used.length === game.needed ||
      !game.pairs.some(
        (pair, index) => !pair.fixed && pair.ends.length < 2 && !game.used.includes(index),
      ) ||
      range(gridAt(game).cellCount).every((spot) => tileAt(game, spot) !== -1)
    ) {
      if (game.plan?.turn === game.turn && game.plan.routes) {
        game.proof = { key: boardKey(game), routes: game.plan.routes };
      }
      game.lastPlayer = game.active;
      game.active = (game.active + 1) % game.seats.length;
      game.needed = 2;
      game.used = [];
      game.turn += 1;
      game.dueAt = now + placeTime;
      scheduleBots(game, now, game.botWait);
    }
    return true;
  }
  if (game.phase !== 'proof' || game.seats[game.prover ?? -1]?.id !== id) return false;
  if (move.type === 'trace-color' && eligible(game).includes(move.color as number)) {
    const color = move.color as number;
    game.route = { color, cells: [at(pairOf(game, color).ends, 0)] };
    return true;
  }
  const { route } = game;
  if (move.type === 'trace' && route && validTrace(game, route.color, route.cells, move.cell)) {
    const cell = move.cell as number;
    route.cells.push(cell);
    if (cell === pairOf(game, route.color).ends[1]) preserveTrace(game, now);
    return true;
  }
  if (
    move.type === 'end-trace' &&
    route &&
    route.cells.length >= game.reach &&
    pairOf(game, route.color).ends.length === 1
  ) {
    preserveTrace(game, now);
    return true;
  }
  if (move.type === 'undo' && route && route.cells.length > 1) {
    route.cells.pop();
    return true;
  }
  if (move.type === 'erase' && isIndex(move.color, game.pairs.length) && game.paths[move.color]) {
    const color = move.color;
    Reflect.deleteProperty(game.paths, color);
    if (game.mates.includes(color)) {
      pairOf(game, color).ends.pop();
      game.mates = game.mates.filter((other) => other !== color);
    }
    return true;
  }
  if (move.type === 'concede') {
    finishRound(
      game,
      game.seats.length === 1 ? undefined : game.challenger,
      '증명을 포기했어요.',
      now,
    );
    return true;
  }
  if (move.type === 'trace')
    return '현재 경로와 맞닿은 빈 칸이나 연결할 같은 색 끝점을 골라 주세요.';
  if (move.type === 'end-trace')
    return `끝점이 하나인 색은 ${String(game.reach)}칸 이상 이어야 해요.`;
  return false;
}

const isDue = (game: LinkState, seat: LinkSeat, now: Millis) => {
  const due = botDueAt(game, seat);
  return due !== undefined && now >= due;
};

function step(game: LinkState, now: Millis): void {
  if (game.phase === 'finished') return;
  const actor = game.phase === 'proof' ? (game.prover ?? -1) : game.active;
  const seat = seatAt(game, actor);
  const solo = game.seats.length === 1;
  if (game.dueAt !== undefined && now >= game.dueAt) {
    if (game.phase === 'lead') play(game, seat.id, { type: 'lead', first: true }, now);
    else if (game.phase === 'proof') {
      finishRound(
        game,
        solo ? undefined : game.challenger,
        '시간 안에 모든 연결을 증명하지 못했어요.',
        now,
      );
    } else finishRound(game, solo ? undefined : 1 - actor, '배치 시간이 끝났어요.', now);
  } else if (seat.bot && isDue(game, seat, now)) {
    if (game.phase === 'lead') {
      play(game, seat.id, { type: 'lead', first: Boolean(int(game.rng, 0, 1)) }, now);
    } else if (game.phase === 'proof') {
      const routes =
        game.proof?.key === boardKey(game)
          ? game.proof.routes
          : solve(
              game,
              game.pairs.map((pair) => pair.ends),
              200000,
            ).routes;
      for (const [color, cells] of Object.entries(routes ?? {})) {
        keepRoute(game, Number(color), cells);
      }
      if (routes) finishRound(game, actor, '모든 색의 연결을 증명했어요.', now);
      else finishRound(game, solo ? undefined : game.challenger, '증명을 끝내지 못했어요.', now);
    } else {
      if (game.plan?.turn !== game.turn) game.plan = { turn: game.turn, ...botPlan(game, seat) };
      const next = game.plan.moves?.[game.used.length];
      const { turn } = game;
      if (game.plan.challenge) play(game, seat.id, { type: 'challenge' }, now);
      else if (!next || play(game, seat.id, { type: 'place', ...next }, now) !== true) {
        game.plan = undefined;
      }
      if (game.turn === turn) scheduleBots(game, now, game.botWait);
    }
  }
}

function depart(game: LinkState, index: number): void {
  const seat = game.seats[index];
  if (!seat || game.result) return;
  seat.left = true;
  settle(
    game,
    [...game.seats].sort((a, b) => Number(Boolean(a.left)) - Number(Boolean(b.left))),
    (player) => Number(!player.left),
    (player) => (player.left ? '경기 중 나감' : '상대가 나가서 이겼어요.'),
  );
}

/** When `advance` must run next: the phase deadline or the acting computer seat's move time. */
function deadlineOf(game: LinkState, now: Millis): Millis | null {
  if (game.phase === 'finished') return null;
  const actor = game.seats[game.phase === 'proof' ? (game.prover ?? -1) : game.active];
  return nextAfter(now, [game.dueAt, actor?.bot ? botDueAt(game, actor) : undefined]);
}

const stepOf = (game: LinkState, now: Millis): Step<LinkState> => ({
  state: game,
  deadline: deadlineOf(game, now),
});

function create(
  options: LinkOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): LinkState {
  const { botDifficulty } = options;
  const rng = createRng(seed);
  const { size, reach } = levelValues('color-path', options.difficulty ?? 'normal') as {
    size: number;
    reach: number;
  };
  const game: LinkState = {
    rng,
    size,
    reach,
    colours: coloursOf(size),
    difficulty: options.difficulty,
    botDifficulty,
    botWait: botWait[botLevel(undefined, botDifficulty)],
    phase: 'place',
    round: 0,
    turn: 0,
    seats: seats.map(({ name, bot, botDifficulty: level }, index) => ({
      id: seatId(index),
      name,
      bot,
      botDifficulty: level,
      score: 0,
    })),
    log: [],
    boards: [],
    presets: shuffle(rng, [0, 1, 1, 2, 2]),
    pairs: [],
    active: 0,
    needed: 1,
    used: [],
    route: null,
    paths: {},
    mates: [],
  };
  newBoard(game);
  const drawn = int(game.rng, 0, game.seats.length - 1);
  // Calibration lets the first seat place first in round one.
  placeRound(game, now, options.leadSeated ? 0 : drawn);
  return game;
}

function view(game: LinkState, viewer: Viewer): LinkView {
  const id = viewer === 'spectator' ? null : seatId(viewer);
  const { size, cellCount } = gridAt(game);
  const myPlace = game.phase === 'place' && seatAt(game, game.active).id === id;
  const myProof = game.phase === 'proof' && seatAt(game, game.prover).id === id;
  const { route } = game;
  const path = route?.cells ?? [];
  const cells = (pairs: LinkPair[], paths: LinkRoutes, live = false) =>
    range(cellCount).map((cell) => {
      const color = pairs.findIndex((pair) => pair.ends.includes(cell));
      const channel =
        Object.keys(paths).find((key) => paths[key]?.includes(cell)) ??
        (live && path.includes(cell) ? route?.color : undefined);
      const pair =
        color >= 0 ? pairs[color] : channel === undefined ? undefined : pairs[Number(channel)];
      return {
        text: color >= 0 ? pair?.label : pair?.label.toLowerCase(),
        tone: pair?.tone,
        ariaLabel: `${String(Math.floor(cell / size) + 1)}행 ${String((cell % size) + 1)}열${pair ? ` · ${pair.label} ${color >= 0 ? '말' : '경로'}` : ''}`,
        drop: live && myPlace && color === -1 ? { cell } : undefined,
        action:
          live && myProof && route && validTrace(game, route.color, path, cell)
            ? { type: 'trace', cell }
            : undefined,
      };
    });
  // The route, the colour and the lead are all chosen on this grid, so it stays on the table
  // (public/match-view.js `keep`).
  const boards: Record<string, unknown>[] = [
    {
      label: `연결판 · ${String(game.round)}라운드`,
      style: 'mosaic',
      keep: true,
      columns: size,
      cells: cells(game.pairs, game.paths, true),
    },
  ];
  if (game.phase === 'lead' && game.last) {
    boards.push({
      label: '지난 판',
      style: 'mosaic',
      columns: size,
      compact: true,
      cells: cells(game.last.pairs, game.last.paths),
    });
  }
  const groups: Record<string, unknown>[] = [];
  if (myPlace) {
    groups.push({
      label: `색 말 놓기 · ${String(game.used.length)}/${String(game.needed)}`,
      controls: [
        ...game.pairs.flatMap((pair, color) =>
          pair.fixed
            ? []
            : [
                {
                  label: pair.label,
                  detail: `${String(2 - pair.ends.length)}개`,
                  tone: pair.tone,
                  disabled: pair.ends.length >= 2 || game.used.includes(color),
                  drag: { type: 'place', color },
                },
              ],
        ),
        ...(game.lastPlayer !== undefined && !game.used.length
          ? [action(game.seats.length === 1 ? '연결 증명 연습' : '불가능 선언', 'challenge')]
          : []),
      ],
    });
  }
  if (myProof) {
    groups.push({
      label: route
        ? `경로 · ${pairOf(game, route.color).label} ${String(path.length)}칸`
        : '연결할 색',
      controls: [
        ...eligible(game).map((color) => ({
          ...action(pairOf(game, color).label, 'trace-color', { color }),
          tone: pairOf(game, color).tone,
        })),
        ...Object.keys(game.paths).map((color) =>
          action(pairOf(game, Number(color)).label + ' 경로 지우기', 'erase', {
            color: Number(color),
          }),
        ),
        ...(route
          ? [
              action('한 칸 되돌리기', 'undo'),
              ...(pairOf(game, route.color).ends.length === 1
                ? [
                    {
                      ...action('여기에 짝 놓고 연결', 'end-trace'),
                      disabled: path.length < game.reach,
                    },
                  ]
                : []),
            ]
          : []),
        action('증명 포기', 'concede'),
      ],
    });
  }
  if (game.phase === 'lead' && seatAt(game, game.active).id === id) {
    groups.push({
      label: '이번 판 순서',
      controls: [
        action('내가 먼저 놓기', 'lead', { first: true }),
        action('상대가 먼저 놓기', 'lead', { first: false }),
      ],
    });
  }
  return {
    title:
      game.phase === 'finished'
        ? '컬러 링크 결과'
        : game.phase === 'lead'
          ? `${seatAt(game, game.active).name} · 선후공 정하기`
          : game.phase === 'proof'
            ? `${seatAt(game, game.prover).name} · 연결 증명`
            : `${seatAt(game, game.active).name} · 색 말 배치`,
    phase: game.phase,
    dueAt: game.dueAt,
    boards,
    groups,
    help:
      game.phase === 'proof'
        ? [
            `색을 골라 이어진 칸을 차례로 누르세요. 경로는 말이 놓인 칸을 포함해 ${String(game.reach)}칸 이상이고 서로 겹칠 수 없어요.`,
            `하나뿐인 색은 ${String(game.reach)}칸 이상 이은 끝 칸에 짝을 놓아요.`,
          ]
        : game.phase === 'lead'
          ? '새 판을 보고 먼저 놓을 사람을 정해요.'
          : [
              `${game.needed === 1 ? '첫 차례에는 말 1개만' : '서로 다른 색 말 2개를'} 빈칸에 놓아요.`,
              '상대가 놓은 판을 이을 수 없다고 보면 놓기 전에 불가능을 선언하세요.',
            ],
    results: [
      ...game.seats.map((seat) => `${format(seat)} · 승점 ${String(seat.score)}점`),
      ...game.log.slice(-3),
    ],
  };
}

const engine: GameEngine<LinkState, unknown, LinkView, LinkOptions> & {
  result(state: LinkState): ReturnType<typeof resultBySeat>;
} = {
  id: 'color-path',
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
    step(game, now);
    return stepOf(game, now);
  },
  leave(state, seat, now) {
    const game = cloneState(state);
    depart(game, seat);
    return stepOf(game, now);
  },
  view,
  /** The settled result by seat index for the room (the legacy `result` stays keyed by seat id). */
  result: (state) => resultBySeat(state.result, state.seats.length),
};

export default engine;
