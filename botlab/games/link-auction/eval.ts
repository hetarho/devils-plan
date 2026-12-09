// Shared reading tools for strategies (not in the engine): a whole-board value, the eight ways a round's three
// points can be split, and the value of a bid against a list of rival bids. Entrants may call, copy or ignore these.
import { EMPTY, FIELDS, LINES, ROUND_COINS, emptyLine, fives, legalBids, type Board } from './core.ts';
import { shape, worths } from './expert.ts';

/** A won game in shape points. */
export const WIN = 1e7;

/** What all empty points together are worth to a colour: the sum of the built-in bot's `shape` over them. */
export function potential(cells: Int8Array, colour: number): number {
  let total = 0;
  for (let cell = 0; cell < FIELDS; cell += 1) if (cells[cell] === EMPTY) total += shape(cells, cell, colour);
  return total;
}

/** Empty points where one stone of the colour finishes exactly five. */
export function finishers(cells: Int8Array, colour: number): number[] {
  const list: number[] = [];
  for (let cell = 0; cell < FIELDS; cell += 1) {
    if (cells[cell] !== EMPTY) continue;
    cells[cell] = colour;
    if (fives(cells, colour, [cell]) > 0) list.push(cell);
    cells[cell] = EMPTY;
  }
  return list;
}

/**
 * The value to `colour` of each split of the three marked points: entry `p` has bit i set when point i goes to
 * `colour`. WIN / −WIN when the split ends the game, 0 for a shared end, else the potential lead after it.
 */
export function outcomes(board: Board, colour: number): Float64Array {
  const values = new Float64Array(8);
  const { cells, marks } = board;
  for (let split = 0; split < 8; split += 1) {
    for (let index = 0; index < 3; index += 1) cells[marks[index] as number] = split & (1 << index) ? colour : 1 - colour;
    const mine = fives(cells, colour, marks);
    const theirs = fives(cells, 1 - colour, marks);
    values[split] = mine > theirs ? WIN : theirs > mine ? -WIN : mine > 0 ? 0 : potential(cells, colour) - potential(cells, 1 - colour);
  }
  for (const cell of marks) cells[cell] = EMPTY;
  return values;
}

/** The split a pair of bids produces, as an index into `outcomes` (from the side of the bidder of `mine`). */
export const splitOf = (mine: readonly number[], theirs: readonly number[], marker: boolean): number => {
  let split = 0;
  for (let index = 0; index < 3; index += 1) {
    const a = mine[index] as number;
    const b = theirs[index] as number;
    if (a > b || (a === b && !marker)) split |= 1 << index;
  }
  return split;
};

const total = (bid: readonly number[]): number => (bid[0] as number) + (bid[1] as number) + (bid[2] as number);
export const nextCoins = (coins: number, bid: readonly number[]): number => ROUND_COINS + Math.floor((coins - total(bid)) / 2);

/** What a pair of bids is worth to the bidder of `mine`: the split's value plus `coin` shape points per coin of lead next round. */
export function payoff(values: Float64Array, mine: readonly number[], theirs: readonly number[], marker: boolean, coins: number, rivalCoins: number, coin: number): number {
  const value = values[splitOf(mine, theirs, marker)] as number;
  if (value >= WIN || value <= -WIN) return value;
  return value + coin * (nextCoins(coins, mine) - nextCoins(rivalCoins, theirs));
}

export interface Rated {
  bid: number[];
  value: number;
}

/** Every legal bid of `colour` with its mean payoff against `rivalBids`, best first (ties: the cheaper bid). */
export function rateBids(board: Board, colour: number, rivalBids: readonly (readonly number[])[], coin: number, values = outcomes(board, colour)): Rated[] {
  const coins = board.coins[colour] as number;
  const rivalCoins = board.coins[1 - colour] as number;
  const marker = board.selector === colour;
  const rated = legalBids(coins).map((bid) => {
    let sum = 0;
    for (const theirs of rivalBids) sum += payoff(values, bid, theirs, marker, coins, rivalCoins, coin);
    return { bid, value: sum / rivalBids.length };
  });
  return rated.sort((a, b) => b.value - a.value || total(a.bid) - total(b.bid));
}

/** The `count` best lines by the built-in bot's marking value (own shape + centre − guard × rival shape), no noise. */
export function shortlist(board: Board, colour: number, count: number, guard = 1): number[][] {
  const worth = worths(board.cells, colour, guard);
  const scored: { line: number[]; value: number }[] = [];
  for (const line of LINES) {
    if (!emptyLine(board.cells, line)) continue;
    scored.push({ line, value: (worth[line[0] as number] as number) + (worth[line[1] as number] as number) + (worth[line[2] as number] as number) });
  }
  return scored.sort((a, b) => b.value - a.value).slice(0, count).map((entry) => entry.line);
}

/** The `count` best shortlisted lines by `value(board after marking)`, best first. */
export function rateLines(board: Board, colour: number, count: number, value: (next: Board) => number): { line: number[]; value: number }[] {
  return shortlist(board, colour, count)
    .map((line) => ({ line, value: value({ ...board, marks: line, phase: 1, turn: colour }) }))
    .sort((a, b) => b.value - a.value);
}
