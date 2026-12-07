// Point Gomoku reference player (GAMES-20): a scripted stand-in for an average player who has learned the rules.
// It sees only its own seat's view (where the rival's bid stays hidden until the reveal) and shares no decision code
// with the computer seats. It uses only the rule helpers the engine exports. Ported from
// games/calibration/reference-gomoku.mjs.
//
// Rules
// - Line value: a stone's value for a colour adds, over the four axes, the run it joins: 1, 3, 9 or 27 for one to four
//   stones, times one plus its open ends, and 1000 for exactly five. A run that is longer than five, or has no room left
//   for exactly five, is worth nothing.
// - Selector: mark the three consecutive empty points whose own line value is highest with all three taken.
//   Instead of extending, it marks a triple that completes its own five first; else, when the rival has a point that
//   completes five (an open four) or a point that turns an open three into an open four, it marks the triple that
//   covers the most such points, the highest own value breaking ties.
// - Bidding: split all its coins over the three marked points, at least one coin each (GAMES-13), in proportion to
//   one plus how much each point extends its own line and blocks the rival's (each value taken with all three points
//   on that side). Then add seeded noise of -1, 0 or +1 coin per point, keeping the minimum and its holdings.
// - Seeded noise: about 15% of decisions take a random legal choice instead: any legal triple, or a random number of
//   its coins (at least three) spread at random with at least one coin per point.
// - Every tie is broken by its seeded random.

import {
  GOMOKU_AXES,
  GOMOKU_SIZE,
  gomokuField,
  gomokuOptions,
  type Cell,
} from '../src/games/link-auction.ts';
import type { Reference } from './harness.ts';
import { randomSource, seatId, type Random } from './random.ts';

export const noise = 0.15;

const runScore = [0, 1, 3, 9, 27];
const fiveScore = 1000;

/** The part of the Point Gomoku view the reference reads. */
export interface GomokuView {
  phase: string;
  activeId: string | null;
  board: Cell[];
  marks: number[];
  coins?: number;
  bid: number[] | null;
  seats: { id: string; color: number }[];
}

// The value of a stone of `color` on `cell` of `board` (the stone itself assumed placed).
function value(board: readonly Cell[], cell: number, color: number): number {
  const x = cell % GOMOKU_SIZE;
  const y = Math.floor(cell / GOMOKU_SIZE);
  const at = (step: number, dx: number, dy: number): Cell | undefined =>
    step === 0 ? color : board[gomokuField(x + step * dx, y + step * dy)];
  let total = 0;
  for (const [dx, dy] of GOMOKU_AXES) {
    let run = 1;
    let open = 0;
    let room = 1;
    for (const sign of [1, -1]) {
      let step = sign;
      while (at(step, dx, dy) === color) step += sign;
      run += Math.abs(step) - 1;
      open += Number(at(step, dx, dy) === null);
      for (
        let far = sign;
        Math.abs(far) <= 4 && [null, color].includes(at(far, dx, dy) as Cell);
        far += sign
      ) {
        room += 1;
      }
    }
    if (run === 5) total += fiveScore;
    else if (run < 5 && room >= 5) total += (runScore[run] ?? 0) * (1 + open);
  }
  return total;
}

const placed = (board: readonly Cell[], cells: readonly number[], color: number): Cell[] => {
  const copy = board.slice();
  for (const cell of cells) copy[cell] = color;
  return copy;
};

const lineValue = (board: readonly Cell[], cells: readonly number[], color: number): number => {
  const after = placed(board, cells, color);
  return cells.reduce((sum, cell) => sum + value(after, cell, color), 0);
};

// The longest run a single stone of `color` on `cell` would make, and whether that run is open at both ends.
function longest(
  board: readonly Cell[],
  cell: number,
  color: number,
): { run: number; open: number } {
  const x = cell % GOMOKU_SIZE;
  const y = Math.floor(cell / GOMOKU_SIZE);
  let best = { run: 0, open: 0 };
  for (const [dx, dy] of GOMOKU_AXES) {
    let run = 1;
    let open = 0;
    for (const sign of [1, -1]) {
      let step = sign;
      while (board[gomokuField(x + step * dx, y + step * dy)] === color) step += sign;
      run += Math.abs(step) - 1;
      open += Number(board[gomokuField(x + step * dx, y + step * dy)] === null);
    }
    if (run === 5 || (run === 4 && open === 2 && best.run !== 5)) best = { run, open };
  }
  return best;
}

function choose<T>(random: Random, options: readonly T[], score: (option: T) => number): T {
  let best = -Infinity;
  let selected: T | null = null;
  for (const option of random.shuffle(options)) {
    const worth = score(option);
    if (worth > best) {
      best = worth;
      selected = option;
    }
  }
  if (selected === null) throw new Error('no legal triple of points');
  return selected;
}

function target(random: Random, board: readonly Cell[], color: number): number[] {
  const options = gomokuOptions([...board]);
  if (random.int(0, 99) < noise * 100) return random.pick(options);
  const rival = 1 - color;
  const cells = [...new Set(options.flat())];
  const own = new Set(cells.filter((cell) => longest(board, cell, color).run === 5));
  const fours = new Set(cells.filter((cell) => longest(board, cell, rival).run === 5));
  const threes = new Set(cells.filter((cell) => longest(board, cell, rival).run === 4));
  const urgent = [own, fours, threes].find((set) => set.size);
  if (urgent) {
    const covering = options.filter((line) => line.some((cell) => urgent.has(cell)));
    return choose(
      random,
      covering,
      (line) =>
        line.filter((cell) => urgent.has(cell)).length * 1e6 + lineValue(board, line, color),
    );
  }
  return choose(random, options, (line) => lineValue(board, line, color));
}

function bid(
  random: Random,
  board: readonly Cell[],
  marks: readonly number[],
  color: number,
  coins: number,
): number[] {
  const plan = marks.map(() => 1);
  let spare = coins - plan.length;
  if (spare <= 0) return plan;
  if (random.int(0, 99) < noise * 100) {
    for (let coin = random.int(0, spare); coin > 0; coin -= 1) {
      const index = random.int(0, plan.length - 1);
      plan[index] = (plan[index] ?? 0) + 1;
    }
    return plan;
  }
  const mine = placed(board, marks, color);
  const theirs = placed(board, marks, 1 - color);
  const weights = marks.map(
    (cell) => 1 + value(mine, cell, color) + value(theirs, cell, 1 - color),
  );
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  for (const [index, weight] of weights.entries()) {
    plan[index] = (plan[index] ?? 0) + Math.floor((spare * weight) / total);
  }
  spare = coins - plan.reduce((sum, coin) => sum + coin, 0);
  const heaviest = weights.indexOf(Math.max(...weights));
  plan[heaviest] = (plan[heaviest] ?? 0) + spare;
  for (const index of plan.keys()) {
    const delta = random.int(-1, 1);
    const used = plan.reduce((sum, coin) => sum + coin, 0);
    if (delta < 0 && (plan[index] ?? 0) > 1) plan[index] = (plan[index] ?? 0) - 1;
    if (delta > 0 && used < coins) plan[index] = (plan[index] ?? 0) + 1;
  }
  return plan;
}

export function createGomokuDecision(seed: number) {
  const random = randomSource(seed);
  return function decide(view: GomokuView, id: string): Record<string, unknown> {
    const color = view.seats.find((seat) => seat.id === id)?.color;
    if (color === undefined) throw new Error(`seat ${id} has no colour`);
    if (view.phase === 'target') {
      const line = target(random, view.board, color);
      return { action: 'target', start: line[0], end: line[2] };
    }
    if (view.phase === 'bid') {
      return { action: 'bid', coins: bid(random, view.board, view.marks, color, view.coins ?? 0) };
    }
    throw new Error(`reference has no move in phase ${view.phase}`);
  };
}

/** The reference of one seat: it marks when it is the selector and bids once while its own bid is open. */
export function createGomokuReference(seat: number, seed: number): Reference {
  const decide = createGomokuDecision(seed);
  const id = seatId(seat);
  return {
    plan(view, now) {
      const own = view as GomokuView;
      const ready =
        own.phase === 'target' ? own.activeId === id : own.phase === 'bid' && own.bid === null;
      return ready ? { at: now, move: decide(own, id) } : null;
    },
  };
}
