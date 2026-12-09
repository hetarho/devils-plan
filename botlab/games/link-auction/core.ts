// Point Gomoku (engine id link-auction) as a fast core: the rules of packages/engine/src/games/link-auction.ts on
// flat arrays, for strategies and playouts to think with. The real engine stays the referee (lab.ts).
//
// Two seats, called by their colour 0 and 1 (the engine's seat order). One shared 19×19 board, cell = y * 19 + x.
// A round: the marker (`selector`) marks three empty points in a line (phase TARGET, a `line` turn), then BOTH seats
// bid coins on each of the three points in secret and at the same time (phase BID, a `bid` turn each). The higher
// bid takes the point; an equal bid goes to the seat that did NOT mark. A seat with a run of exactly five wins
// (six or more is not five); when both make five in the same round the one with more such runs wins, else a tie.
// Coins: bids are at least 1 a point and at most the seat's coins in total; after a round a seat has
// 10 + floor(unspent / 2). The marker alternates every round.
//
// Simultaneous bids in a one-mover-at-a-time core: the core takes the two bids one after the other and keeps the
// first one SEALED (in a module-private map, not on the board) until the second arrives. So a strategy that is
// handed a board can never read the rival's bid, and `turn` in the BID phase only says whose bid is asked for now.

export const SIZE = 19;
export const FIELDS = SIZE * SIZE;
export const EMPTY = -1;
export const TARGET = 0;
export const BID = 1;
export const DONE = 2;
export const ROUND_COINS = 10;
export const MINIMUM_BID = 1;
export const DX = [1, 0, 1, 1];
export const DY = [0, 1, 1, -1];

/** One decision: a `line` (three points in index order) in TARGET, a `bid` (coins per marked point) in BID. */
export interface Turn {
  line?: number[];
  bid?: number[];
}

export interface Board {
  /** EMPTY, or the colour of the stone. */
  cells: Int8Array;
  /** Coins by colour, before this round's bids. */
  coins: number[];
  /** The colour that marks this round. */
  selector: number;
  phase: number;
  round: number;
  /** The three marked points in index order ([] in TARGET). */
  marks: number[];
  /** The colour whose decision is asked for now. */
  turn: number;
  /** When DONE: the winning colours (two = a shared result). */
  winners: number[] | null;
  reason: string;
}

/** Every geometric triple, in the engine's listing order (start cell ascending, axes → ↓ ↘ ↗), each in index order. */
export const LINES: number[][] = [];
for (let start = 0; start < FIELDS; start += 1) {
  const x = start % SIZE;
  const y = Math.floor(start / SIZE);
  for (let axis = 0; axis < 4; axis += 1) {
    const ex = x + 2 * (DX[axis] as number);
    const ey = y + 2 * (DY[axis] as number);
    if (ex < 0 || ey < 0 || ex >= SIZE || ey >= SIZE) continue;
    const middle = (y + (DY[axis] as number)) * SIZE + x + (DX[axis] as number);
    LINES.push([start, middle, ey * SIZE + ex].sort((a, b) => a - b));
  }
}

const sealed = new WeakMap<Board, (number[] | null)[]>();

export function start(selector = 0): Board {
  return { cells: new Int8Array(FIELDS).fill(EMPTY), coins: [ROUND_COINS, ROUND_COINS], selector, phase: TARGET, round: 1, marks: [], turn: selector, winners: null, reason: '' };
}

export function clone(board: Board): Board {
  const copy: Board = { ...board, cells: board.cells.slice(), coins: board.coins.slice(), marks: board.marks.slice(), winners: board.winners ? board.winners.slice() : null };
  const hidden = sealed.get(board);
  if (hidden) sealed.set(copy, hidden.map((bid) => (bid ? bid.slice() : null)));
  return copy;
}

/** True while one seat's bid waits sealed for the other's: the seat to move must not (and cannot) see it. */
export const waiting = (board: Board): boolean => sealed.get(board)?.some((bid) => bid !== null) ?? false;

/**
 * Which colour the core asks first in a BID phase. Both bid on the same knowledge, so the order changes nothing in
 * play; it rotates so that the first bidder (the only bid position an offline study keeps) is the marker in some
 * rounds and the other seat in others, for both colours.
 */
export const firstBidder = (board: Board): number => ((board.round >> 1) & 1 ? board.selector : 1 - board.selector);

export const emptyLine = (cells: Int8Array, line: readonly number[]): boolean =>
  cells[line[0] as number] === EMPTY && cells[line[1] as number] === EMPTY && cells[line[2] as number] === EMPTY;

export function legalLines(cells: Int8Array): number[][] {
  const lines: number[][] = [];
  for (const line of LINES) if (emptyLine(cells, line)) lines.push(line);
  return lines;
}

/** Every bid of three whole coins, each at least 1, summing to at most `coins`. */
export function legalBids(coins: number): number[][] {
  const bids: number[][] = [];
  for (let a = MINIMUM_BID; a <= coins - 2 * MINIMUM_BID; a += 1) {
    for (let b = MINIMUM_BID; a + b <= coins - MINIMUM_BID; b += 1) {
      for (let c = MINIMUM_BID; a + b + c <= coins; c += 1) bids.push([a, b, c]);
    }
  }
  return bids;
}

export function legalTurns(board: Board): Turn[] {
  if (board.phase === TARGET) return legalLines(board.cells).map((line) => ({ line }));
  if (board.phase === BID) return legalBids(board.coins[board.turn] as number).map((bid) => ({ bid }));
  return [];
}

export const key = (turn: Turn): string => (turn.line ? `T${turn.line.join('.')}` : `B${(turn.bid ?? []).join('.')}`);

/** The length of the run of `colour` through `cell` on an axis, and the cell it starts at. */
function run(cells: Int8Array, cell: number, colour: number, axis: number): [number, number] {
  const dx = DX[axis] as number;
  const dy = DY[axis] as number;
  let x = cell % SIZE;
  let y = Math.floor(cell / SIZE);
  while (x - dx >= 0 && x - dx < SIZE && y - dy >= 0 && y - dy < SIZE && cells[(y - dy) * SIZE + x - dx] === colour) {
    x -= dx;
    y -= dy;
  }
  const first = y * SIZE + x;
  let length = 0;
  while (x >= 0 && x < SIZE && y >= 0 && y < SIZE && cells[y * SIZE + x] === colour) {
    length += 1;
    x += dx;
    y += dy;
  }
  return [length, first];
}

/** How many runs of exactly five of `colour` pass through any of `through` (each run counted once). */
export function fives(cells: Int8Array, colour: number, through: readonly number[]): number {
  const seen = new Set<number>();
  for (const cell of through) {
    if (cells[cell] !== colour) continue;
    for (let axis = 0; axis < 4; axis += 1) {
      const [length, first] = run(cells, cell, colour, axis);
      if (length === 5) seen.add(first * 4 + axis);
    }
  }
  return seen.size;
}

/** Who takes each marked point: equal bids go to the seat that did not mark. `bids` is by colour. */
export function owners(selector: number, bids: readonly (readonly number[])[]): number[] {
  const zero = bids[0] as readonly number[];
  const one = bids[1] as readonly number[];
  return [0, 1, 2].map((index) => (zero[index] === one[index] ? 1 - selector : (one[index] as number) > (zero[index] as number) ? 1 : 0));
}

/** Settles a round in place from both bids (by colour): stones, the end of the game, coins, the next marker. */
export function reveal(board: Board, bids: readonly (readonly number[])[]): void {
  const taken = owners(board.selector, bids);
  for (const [index, cell] of board.marks.entries()) board.cells[cell] = taken[index] as number;
  const lines = [fives(board.cells, 0, board.marks), fives(board.cells, 1, board.marks)];
  const most = Math.max(...lines);
  if (most > 0) {
    board.winners = [0, 1].filter((colour) => lines[colour] === most);
    board.reason = board.winners.length === 1 ? 'five' : 'tie';
    board.phase = DONE;
    return;
  }
  if (!LINES.some((line) => emptyLine(board.cells, line))) {
    board.winners = [0, 1];
    board.reason = 'blocked';
    board.phase = DONE;
    return;
  }
  for (const colour of [0, 1]) {
    const spent = (bids[colour] as readonly number[]).reduce((sum, coin) => sum + coin, 0);
    board.coins[colour] = ROUND_COINS + Math.floor(((board.coins[colour] as number) - spent) / 2);
  }
  board.selector = 1 - board.selector;
  board.round += 1;
  board.marks = [];
  board.phase = TARGET;
  board.turn = board.selector;
}

/** Applies a legal turn in place. In BID the first bid is sealed; the second settles the round. */
export function play(board: Board, turn: Turn): void {
  if (board.phase === TARGET) {
    if (!turn.line) throw new Error('a line turn is needed in TARGET');
    board.marks = turn.line.slice();
    board.phase = BID;
    board.turn = firstBidder(board);
    return;
  }
  if (board.phase !== BID || !turn.bid) throw new Error('a bid turn is needed in BID');
  const hidden = sealed.get(board) ?? [null, null];
  hidden[board.turn] = turn.bid.slice();
  const other = hidden[1 - board.turn];
  if (!other) {
    sealed.set(board, hidden);
    board.turn = 1 - board.turn;
    return;
  }
  sealed.delete(board);
  reveal(board, hidden as number[][]);
}

/** 1 for a sole win, 0.5 for a shared result, 0 for a loss. */
export const utility = (board: Board, colour: number): number =>
  board.winners?.includes(colour) ? (board.winners.length === 1 ? 1 : 0.5) : 0;

export const after = (board: Board, turn: Turn): Board => {
  const next = clone(board);
  play(next, turn);
  return next;
};
