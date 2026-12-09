// The engine's built-in bot (all five levels) on the fast core, line for line: `targets`, `decisive`, `bidFor` and
// `shape` of packages/engine/src/games/link-auction.ts. expert.check.ts compares it with the engine decision by
// decision. Entrants may call any of this.
//
// What the bot does: as marker it sums, over the three points of every legal line, "my shape there + closeness to
// the centre − guard × the rival's shape there" plus a small random weight, and marks the best line. As bidder it
// rates each point by max(my shape, a win now) + max(rival's shape, its win now), keeps a share of its spare coins
// by the top rating (20% … 100%), and splits that share over the points in proportion to the ratings.
// It reads no turn ahead, never looks at the rival's coins, and from `hard` up its bid has no randomness at all.
import type { Random } from '../../kit.ts';
import { DX, DY, EMPTY, FIELDS, LINES, MINIMUM_BID, SIZE, emptyLine, fives, type Board, type Turn } from './core.ts';

export const FIVE = 10000;
const PATTERNS = [[], [0, 1, 3], [0, 8, 30], [0, 60, 300], [0, 400, 2000]];

export interface Level {
  /** The most random weight added to a line's value, in tenths. */
  noise: number;
  /** How much of the rival's shape on a point counts against marking it. */
  guard: number;
  /** How many coins the planned budget may stray either way. */
  swing: number;
  /** Weight of the rival's shape in a bid. */
  rival: number;
  /** Bids at random (the beginner). */
  scatter?: boolean;
  /** Not in the engine: scales the planned budget (bidding styles for the lab). 1 = the engine's bot. */
  spend?: number;
}
export const LEVELS: Record<string, Level> = {
  beginner: { noise: 180, guard: 0, swing: 5, rival: 0.7, scatter: true },
  easy: { noise: 90, guard: 0, swing: 5, rival: 0.7 },
  normal: { noise: 10, guard: 0, swing: 2, rival: 0.7 },
  hard: { noise: 10, guard: 0.5, swing: 0, rival: 1 },
  expert: { noise: 10, guard: 1, swing: 0, rival: 1 },
};

/** An integer from min to max inclusive. */
export type Draw = (min: number, max: number) => number;
export const drawFrom = (random: Random): Draw => (min, max) => min + Math.floor(random() * (max - min + 1));
/** The engine's own generator from a copy of its state: the port then draws what the engine will draw. */
export function engineDraw(value: number): Draw {
  let state = value >>> 0;
  return (min, max) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return min + Math.floor((state / 4294967296) * (max - min + 1));
  };
}

/** A stone's value at an empty point: by axis, the run it would join and its open ends, where five can still fit. */
export function shape(cells: Int8Array, index: number, colour: number): number {
  const x = index % SIZE;
  const y = Math.floor(index / SIZE);
  let value = 0;
  for (let axis = 0; axis < 4; axis += 1) {
    const dx = DX[axis] as number;
    const dy = DY[axis] as number;
    let length = 1;
    let room = 0;
    let open = 0;
    for (let sign = 1; sign >= -1; sign -= 2) {
      let cx = x + sign * dx;
      let cy = y + sign * dy;
      while (cx >= 0 && cy >= 0 && cx < SIZE && cy < SIZE && cells[cy * SIZE + cx] === colour) {
        length += 1;
        cx += sign * dx;
        cy += sign * dy;
      }
      if (cx >= 0 && cy >= 0 && cx < SIZE && cy < SIZE && cells[cy * SIZE + cx] === EMPTY) open += 1;
      for (let reach = 0; reach < 4; reach += 1) {
        if (cx < 0 || cy < 0 || cx >= SIZE || cy >= SIZE) break;
        const at = cells[cy * SIZE + cx];
        if (at !== EMPTY && at !== colour) break;
        room += 1;
        cx += sign * dx;
        cy += sign * dy;
      }
    }
    value += length === 5 ? FIVE : length > 5 || length + room < 5 ? 0 : ((PATTERNS[length] as number[])[open] as number);
  }
  return value;
}

export const centre = (index: number): number => -(Math.abs((index % SIZE) - 9) + Math.abs(Math.floor(index / SIZE) - 9)) / 20;

/** The bot's value of every empty point for marking. */
export function worths(cells: Int8Array, colour: number, guard: number): Float64Array {
  const worth = new Float64Array(FIELDS);
  for (let cell = 0; cell < FIELDS; cell += 1) {
    if (cells[cell] !== EMPTY) continue;
    worth[cell] = shape(cells, cell, colour) + centre(cell) - guard * shape(cells, cell, 1 - colour);
  }
  return worth;
}

/** The line the bot marks: the first of the best by value, each with its own random weight. */
export function targetLine(board: Board, colour: number, level: Level, draw: Draw): number[] {
  const worth = worths(board.cells, colour, level.guard);
  let best = -Infinity;
  let selected: number[] | undefined;
  for (const line of LINES) {
    if (!emptyLine(board.cells, line)) continue;
    let value = draw(0, level.noise) / 10;
    value += worth[line[0] as number] as number;
    value += worth[line[1] as number] as number;
    value += worth[line[2] as number] as number;
    if (value > best) {
      best = value;
      selected = line;
    }
  }
  if (!selected) throw new Error('no line to mark');
  return selected;
}

/** Per marked point: what it adds when `colour` could finish exactly five by taking it with others (10000 / n²). */
export function decisive(board: Board, colour: number): number[] {
  const boost = [0, 0, 0];
  const cells = board.cells;
  for (let subset = 1; subset < 8; subset += 1) {
    const chosen = board.marks.filter((_, index) => subset & (1 << index));
    for (const cell of chosen) cells[cell] = colour;
    const wins = fives(cells, colour, chosen) > 0;
    for (const cell of chosen) cells[cell] = EMPTY;
    if (!wins) continue;
    for (const [index, cell] of board.marks.entries()) {
      if (chosen.includes(cell)) boost[index] = Math.max(boost[index] as number, FIVE / chosen.length ** 2);
    }
  }
  return boost;
}

/** The bot's rating of each marked point for bidding. */
export function stakes(board: Board, colour: number, rivalWeight: number): number[] {
  const attack = decisive(board, colour);
  const defence = decisive(board, 1 - colour);
  return board.marks.map(
    (cell, index) =>
      Math.max(attack[index] as number, shape(board.cells, cell, colour)) +
      Math.max(defence[index] as number, shape(board.cells, cell, 1 - colour)) * rivalWeight,
  );
}

export function bidPlan(board: Board, colour: number, level: Level, draw: Draw): number[] {
  const plan = [MINIMUM_BID, MINIMUM_BID, MINIMUM_BID];
  const spare = (board.coins[colour] as number) - MINIMUM_BID * 3;
  if (spare <= 0) return plan;
  if (level.scatter) {
    for (let coin = draw(1, Math.min(spare, 6)); coin > 0; coin -= 1) {
      const index = draw(0, 2);
      plan[index] = (plan[index] as number) + 1;
    }
    return plan;
  }
  const rated = stakes(board, colour, level.rival);
  const top = Math.max(...rated);
  const share = top >= FIVE / 9 ? 1 : top >= 300 ? 0.75 : top >= 60 ? 0.5 : top >= 8 ? 0.35 : 0.2;
  const budget = Math.max(0, Math.min(spare, Math.round(spare * share * (level.spend ?? 1)) + (level.swing ? draw(-level.swing, level.swing) : 0)));
  const weights = rated.map((stake) => (top >= FIVE / 9 && stake < top / 4 ? 0 : stake + 1));
  const total = weights.reduce((sum, value) => sum + value, 0);
  let left = budget;
  for (const [index, value] of weights.entries()) {
    const coins = Math.floor((budget * value) / total);
    plan[index] = (plan[index] as number) + coins;
    left -= coins;
  }
  const best = rated.indexOf(top);
  plan[best] = (plan[best] as number) + left;
  return plan;
}

/** The bot's whole decision for the colour to move. */
export function botTurn(board: Board, level: Level, draw: Draw): Turn {
  return board.marks.length === 0 ? { line: targetLine(board, board.turn, level, draw) } : { bid: bidPlan(board, board.turn, level, draw) };
}
