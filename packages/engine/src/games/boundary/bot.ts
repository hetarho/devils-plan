// The Wall Go heuristic bot (GAMES-14, GAMES-11): distances, influence, the one- and two-turn readings, the `expert`
// tree search's entry, placement and the action a seat plays when its time runs out.

import { atLeast, levelTable } from '../../bots.ts';
import { pick } from '../../rng.ts';
import { required } from '../shared/required.ts';
import {
  borders,
  choices,
  isClassic,
  levelOf,
  passages,
  playing,
  playingIds,
  setupKinds,
  SIZE,
  territory,
  TOTAL,
  weight,
  type Border,
  type Move,
  type Pawn,
  type WallAction,
  type WallSeat,
  type WallSet,
  type WallState,
} from './board.ts';
import { searchRoots } from './search.ts';

const BREAK_COST = 2.5;
const CLUTTER = 0.8;
const OPEN_BORDER = 0.6;
// How a computer weighs a board, in cells of lead.
const DECIDED = 60; // a board that ends won; one that a rival's reply ends lost costs as much
const CLOSING = 0.5; // ending a board it trails beats playing on for the same margin
const CUT_COST = 100; // each settled cell of its own a move gives up: above DECIDED, so land is never traded for time
const CANDIDATES = 6; // moves the hard level reads ahead
const REPLIES = 3; // rival answers it braces for after each of them
// How far below its best move each level strays, calibrated against the reference player (GAMES-20, T077 report).
// easy also keeps to the better half of its moves; beginner takes any legal move and wall.
const SLACK = levelTable({ beginner: Infinity, easy: 7, normal: 4.5, hard: 3, expert: 0 });
// hard reads its best moves and braces for the next seat's best answers to each.
interface Depth {
  candidates: number;
  replies: number;
}
const LOOKAHEAD = levelTable<Depth | null>({
  beginner: null,
  easy: null,
  normal: null,
  hard: { candidates: CANDIDATES, replies: REPLIES },
  expert: null,
});

function distances(open: readonly number[][], sources: readonly number[]): number[] {
  const steps = Array<number>(TOTAL).fill(Infinity);
  for (const cell of sources) steps[cell] = 0;
  const queue = [...sources];
  for (const from of queue) {
    for (const to of open[from] ?? []) {
      if (steps[to] === Infinity) {
        steps[to] = (steps[from] ?? 0) + 1;
        queue.push(to);
      }
    }
  }
  return steps;
}

// Bot estimate: a cell leans to the player whose nearest piece is strictly closest; equal distances lean to nobody.
export function influence(
  ids: readonly string[],
  open: readonly number[][],
  pieces: readonly { id: string; cell: number }[],
): { owner: number[]; counts: number[] } {
  const reach = ids.map((id) =>
    distances(
      open,
      pieces.filter((piece) => piece.id === id).map((piece) => piece.cell),
    ),
  );
  const owner = Array<number>(TOTAL).fill(-1);
  const counts = ids.map(() => 0);
  for (let cell = 0; cell < TOTAL; cell += 1) {
    let best = Infinity;
    for (const [index, steps] of reach.entries()) {
      const step = steps[cell] ?? Infinity;
      if (step < best) {
        best = step;
        owner[cell] = index;
      } else if (step === best) owner[cell] = -1;
    }
    const taken = owner[cell] ?? -1;
    if (taken >= 0) counts[taken] = (counts[taken] ?? 0) + 1;
  }
  return { owner, counts };
}

interface Outlook {
  value: number;
  settled: number;
  live: boolean;
}

// A seat's standing on a board, in cells of lead. reply marks a board the rival moved last.
function outlook(
  game: WallState,
  id: string,
  walls: WallSet,
  pieces: readonly Pawn[],
  built: string | null,
  reply = false,
): Outlook {
  const map = territory(game, walls, pieces);
  const mine = map.entries.findIndex((entry) => entry.id === id);
  const settled = required(map.entries[mine], 'own standing').points;
  if (map.entries.length === 1) return { value: settled, settled, live: true };
  const lead = (values: readonly number[]): number =>
    (values[mine] ?? 0) - Math.max(...values.filter((_, index) => index !== mine));
  if (!map.contested) {
    const margin = lead(map.entries.map(weight));
    return {
      value:
        margin + (margin > 0 ? DECIDED : margin === 0 ? DECIDED / 2 : reply ? -DECIDED : CLOSING),
      settled,
      live: false,
    };
  }
  const { owner, counts } = influence(
    map.entries.map((entry) => entry.id),
    map.open,
    pieces,
  );
  const [a, b] = built ? built.split(':').map((cell) => owner[Number(cell)] ?? -1) : [-1, -1];
  let gaps = 0;
  for (let cell = 0; cell < TOTAL; cell += 1) {
    if (owner[cell] === mine) {
      gaps += (map.open[cell] ?? []).filter((other) => owner[other] !== mine).length;
    }
  }
  return {
    value:
      lead(counts) -
      gaps * OPEN_BORDER +
      (a !== b ? 0 : a === mine ? -CLUTTER : (a ?? -1) >= 0 ? CLUTTER / 2 : 0),
    settled,
    live: true,
  };
}

export interface Prospect {
  move: Move;
  edge: string;
  walls: Set<string>;
  pieces: Pawn[];
  live: boolean;
  toll: number;
  value: number;
}

// Every move and wall a seat can make, best first. toll is what the move itself costs: a spent break and settled land given up.
function prospects(
  game: WallState,
  seat: WallSeat,
  walls: WallSet,
  pieces: readonly Pawn[],
): Prospect[] {
  const { entries } = territory(game, walls, pieces);
  const held = required(
    entries.find((entry) => entry.id === seat.id),
    'own standing',
  ).points;
  const list: Prospect[] = [];
  for (const move of choices(game, seat, walls, pieces)) {
    const moved = pieces.map((piece) =>
      piece.cell === move.from ? { ...piece, cell: move.to } : piece,
    );
    const base = new Set(walls);
    if (move.break) base.delete(move.break);
    for (const side of borders(base, move.to)) {
      const built = new Set(base).add(side.edge);
      const { value, settled, live } = outlook(game, seat.id, built, moved, side.edge);
      const toll =
        (move.break ? BREAK_COST : 0) + (live ? Math.max(0, held - settled) * CUT_COST : 0);
      list.push({
        move,
        edge: side.edge,
        walls: built,
        pieces: moved,
        live,
        toll,
        value: value - toll,
      });
    }
  }
  return list.sort((a, b) => b.value - a.value);
}

function foresight(game: WallState, seat: WallSeat, option: Prospect, depth: Depth): number {
  if (!option.live) return option.value;
  const start = game.seats.indexOf(seat);
  for (let step = 1; step < game.seats.length; step += 1) {
    const rival = required(game.seats[(start + step) % game.seats.length], 'rival');
    if (!playing(game, rival)) continue;
    const answers = prospects(game, rival, option.walls, option.pieces).slice(0, depth.replies);
    if (answers.length) {
      return (
        Math.min(
          ...answers.map(
            (reply) => outlook(game, seat.id, reply.walls, reply.pieces, null, true).value,
          ),
        ) - option.toll
      );
    }
  }
  return option.value;
}

// A computer's move and the wall it plans with it. expert plays the first root of the tree search (GAMES-14), which draws
// nothing from the game RNG; the lower levels pick among their one-turn or two-turn readings.
function scheme(game: WallState, seat: WallSeat): { move: Move; edge: string } {
  const level = levelOf(game, seat);
  if (level === 'expert') {
    const { move, edge } = required(searchRoots(game, seat)[0], 'first root');
    return { move, edge };
  }
  let options = prospects(game, seat, new Set(game.walls), game.pieces);
  const depth = LOOKAHEAD[level];
  if (depth) {
    options = options.slice(0, depth.candidates);
    for (const option of options) option.value = foresight(game, seat, option, depth);
    options.sort((a, b) => b.value - a.value);
  }
  const best = required(options[0], 'first option').value;
  const near = options.filter((option) => option.value >= best - SLACK[level]);
  return pick(game.rng, level === 'easy' ? near.slice(0, Math.ceil(options.length / 2)) : near);
}


// The `expert` placement value of a pawn on an open cell: the cells its seat reaches first minus the largest rival's,
// less a tenth of its distance from the centre (GAMES-14, ADMIN-8).
export function placementValue(game: WallState, seat: WallSeat, cell: number): number {
  const ids = playingIds(game);
  const mine = ids.indexOf(seat.id);
  const { counts } = influence(ids, passages(new Set(game.walls)), [
    ...game.pieces,
    { id: seat.id, cell },
  ]);
  const offset = Math.abs((cell % SIZE) - 3) + Math.abs(Math.floor(cell / SIZE) - 3);
  return (
    (counts[mine] ?? 0) - Math.max(0, ...counts.filter((_, index) => index !== mine)) - offset / 10
  );
}

function placement(game: WallState, seat: WallSeat): WallAction {
  const level = levelOf(game, seat);
  const options = Array.from({ length: TOTAL }, (_, cell) => cell)
    .filter((cell) => !game.pieces.some((piece) => piece.cell === cell))
    .map((cell) => ({ cell, value: placementValue(game, seat, cell) }))
    .sort((a, b) => b.value - a.value);
  const pool = options.slice(
    0,
    atLeast(level, 'hard') ? 2 : level === 'normal' ? 5 : Math.ceil(options.length / 2),
  );
  return {
    action: 'setup',
    kind: pick(game.rng, setupKinds(game)),
    cell: pick(game.rng, pool).cell,
  };
}

// An AI seat whose move came through `act` and ran out of time on the wall builds the wall that suits the board best.
function bestWall(game: WallState, seat: WallSeat, options: readonly Border[]): Border {
  const walls = new Set(game.walls);
  const ranked = options
    .map((side) => ({
      side,
      value: outlook(game, seat.id, new Set(walls).add(side.edge), game.pieces, side.edge).value,
    }))
    .sort((a, b) => b.value - a.value);
  return required(ranked[0], 'first wall').side;
}

// The action a seat plays when its time runs out, or null when the rules leave it nothing to play and the turn passes.
export function automated(game: WallState, seat: WallSeat): WallAction | null {
  if (game.phase === 'setup') {
    if (seat.bot || seat.ai) return placement(game, seat);
    const open = Array.from({ length: TOTAL }, (_, index) => index).filter(
      (cell) => !game.pieces.some((piece) => piece.cell === cell),
    );
    return { action: 'setup', kind: pick(game.rng, setupKinds(game)), cell: pick(game.rng, open) };
  }
  if (game.phase === 'wall') {
    const options = borders(new Set(game.walls), required(game.moved, 'moved pawn'));
    const planned = options.find((option) => option.edge === game.plan);
    return {
      action: 'wall',
      edge: (planned ?? (seat.ai ? bestWall(game, seat, options) : pick(game.rng, options))).edge,
    };
  }
  if (seat.bot || seat.ai) {
    const choice = scheme(game, seat);
    game.plan = choice.edge;
    return { action: 'move', ...choice.move };
  }
  const moves = choices(game, seat, new Set(game.walls), game.pieces);
  if (isClassic(game)) {
    // season 2: the time-out moves no pawn and breaks no wall: a random own pawn with an open side stays and a random
    // open wall follows (GAMES-14); a seat whose every pawn is walled in has nothing to play and passes the turn
    const stays = moves.filter((move) => move.from === move.to && !move.break);
    return stays.length ? { action: 'move', ...pick(game.rng, stays) } : null;
  }
  const free = moves.filter((move) => !move.break);
  return { action: 'move', ...pick(game.rng, free.length ? free : moves) };
}
