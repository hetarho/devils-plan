// The expert's reading (expert.ts `outlook`, `prospects`, `search`, `ownLead`), rewritten to run without allocation:
// one mutable board with make/unmake, typed scratch arrays, and the territory and reach maps computed once per position.
// With the expert's numbers it ranks every turn exactly as expert.ts does (tuned.scratch/same.ts checks that);
// every number is a parameter, and two optional terms (`settled`, `rivalBorder`) are off at their defaults.
import { EDGE, EDGE_A, EDGE_B, NEIGHBOR, TOTAL, clone, legalMoves, openSides, type Board, type Turn } from '../core.ts';

export interface Knobs {
  breakCost: number;
  breakOpen: number;
  clutter: number;
  /** The bonus for a wall inside a rival's reach, as a share of `clutter` (the expert: one half). */
  intrude: number;
  openBorder: number;
  decided: number;
  closing: number;
  cutCost: number;
  /** New: weight on the lead in sealed cells on a live board. Expert: 0. */
  settled: number;
  /** New: bonus per open edge on the border of the strongest rival's reach. Expert: 0. */
  rivalBorder: number;
}

export const EXPERT_KNOBS: Knobs = {
  breakCost: 2.5,
  breakOpen: 12,
  clutter: 0.8,
  intrude: 0.5,
  openBorder: 0.6,
  decided: 60,
  closing: 0.5,
  cutCost: 100,
  settled: 0,
  rivalBorder: 0,
};

const TIE = 1e-9;

// ---- position maps (scratch, single-threaded, not re-entrant) ----
const regionOf = new Int8Array(TOTAL);
const regionSize = new Int32Array(TOTAL);
const regionOwner = new Int8Array(TOTAL);
const queue = new Int8Array(TOTAL);
const dist = new Int8Array(3 * TOTAL);
const near = new Int8Array(TOTAL);
const points = [0, 0, 0];
const biggest = [0, 0, 0];
const counts = [0, 0, 0];
const gapsOf = [0, 0, 0];

/** Sealed points per seat into `points`/`biggest`; returns whether rivals still share a live area (core `territory`). */
function settle(board: Board): boolean {
  const { walls, cell, owner, occupied, breaker } = board;
  const seats = board.seats;
  regionOf.fill(-1);
  let count = 0;
  for (let first = 0; first < TOTAL; first += 1) {
    if ((regionOf[first] as number) >= 0) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = first;
    regionOf[first] = count;
    while (head < tail) {
      const at = queue[head++] as number;
      for (let d = 0; d < 4; d += 1) {
        const to = NEIGHBOR[at * 4 + d] as number;
        if (to < 0 || (regionOf[to] as number) >= 0 || walls[EDGE[at * 4 + d] as number] === 1) continue;
        regionOf[to] = count;
        queue[tail++] = to;
      }
    }
    regionSize[count] = tail;
    count += 1;
  }
  regionOwner.fill(-1, 0, count);
  for (let pawn = 0; pawn < cell.length; pawn += 1) {
    const region = regionOf[cell[pawn] as number] as number;
    const seat = owner[pawn] as number;
    const had = regionOwner[region] as number;
    regionOwner[region] = had === -1 || had === seat ? seat : -2;
  }
  for (let seat = 0; seat < seats; seat += 1) {
    points[seat] = 0;
    biggest[seat] = 0;
  }
  let shared = false;
  for (let region = 0; region < count; region += 1) {
    const seat = regionOwner[region] as number;
    if (seat === -2) shared = true;
    if (seat < 0) continue;
    const area = regionSize[region] as number;
    points[seat] = (points[seat] as number) + area;
    if (area > (biggest[seat] as number)) biggest[seat] = area;
  }
  if (!shared) return false;
  // a pawn in a shared area keeps the board open when it has any move: a free neighbour across an open edge, or across
  // a wall while its seat holds the break (core `legalMoves` has a move exactly then)
  for (let pawn = 0; pawn < cell.length; pawn += 1) {
    const from = cell[pawn] as number;
    if (regionOwner[regionOf[from] as number] !== -2) continue;
    const free = breaker[owner[pawn] as number] === true;
    for (let d = 0; d < 4; d += 1) {
      const to = NEIGHBOR[from * 4 + d] as number;
      if (to < 0 || occupied[to] === 1) continue;
      if (free || walls[EDGE[from * 4 + d] as number] !== 1) return true;
    }
  }
  return false;
}

/** Who reaches each cell strictly first by walking distance (core `influence`) into `near`/`counts`. */
function spread(board: Board): void {
  const { walls, cell, owner } = board;
  const seats = board.seats;
  const pawns = cell.length;
  dist.fill(127, 0, seats * TOTAL);
  for (let seat = 0; seat < seats; seat += 1) {
    const base = seat * TOTAL;
    let head = 0;
    let tail = 0;
    for (let pawn = 0; pawn < pawns; pawn += 1) {
      if (owner[pawn] !== seat) continue;
      const at = cell[pawn] as number;
      if (dist[base + at] === 127) {
        dist[base + at] = 0;
        queue[tail++] = at;
      }
    }
    while (head < tail) {
      const at = queue[head++] as number;
      const next = (dist[base + at] as number) + 1;
      const k = at * 4;
      for (let d = 0; d < 4; d += 1) {
        const to = NEIGHBOR[k + d] as number;
        if (to < 0 || dist[base + to] !== 127 || walls[EDGE[k + d] as number] === 1) continue;
        dist[base + to] = next;
        queue[tail++] = to;
      }
    }
  }
  let c0 = 0;
  let c1 = 0;
  let c2 = 0;
  if (seats === 2) {
    for (let at = 0; at < TOTAL; at += 1) {
      const d0 = dist[at] as number;
      const d1 = dist[TOTAL + at] as number;
      if (d0 < d1) {
        near[at] = 0;
        c0 += 1;
      } else if (d1 < d0) {
        near[at] = 1;
        c1 += 1;
      } else near[at] = -1;
    }
  } else {
    for (let at = 0; at < TOTAL; at += 1) {
      let best = 127;
      let who = -1;
      for (let seat = 0; seat < seats; seat += 1) {
        const steps = dist[seat * TOTAL + at] as number;
        if (steps < best) {
          best = steps;
          who = seat;
        } else if (steps === best) who = -1;
      }
      near[at] = who;
      if (who === 0) c0 += 1;
      else if (who === 1) c1 += 1;
      else if (who === 2) c2 += 1;
    }
  }
  counts[0] = c0;
  counts[1] = c1;
  counts[2] = c2;
}

/** Open edges between a seat's reach and any other cell. */
function gaps(board: Board, seat: number): number {
  const { walls } = board;
  let open = 0;
  for (let at = 0; at < TOTAL; at += 1) {
    if (near[at] !== seat) continue;
    for (let d = 0; d < 4; d += 1) {
      const other = NEIGHBOR[at * 4 + d] as number;
      if (other >= 0 && walls[EDGE[at * 4 + d] as number] !== 1 && near[other] !== seat) open += 1;
    }
  }
  return open;
}

const leadOf = (values: readonly number[], seats: number, mine: number): number => {
  let best = -Infinity;
  for (let seat = 0; seat < seats; seat += 1) {
    if (seat !== mine && (values[seat] as number) > best) best = values[seat] as number;
  }
  return (values[mine] as number) - best;
};
const weighted = [0, 0, 0];

/** Value of a decided board for `mine` (points and biggest already in place). */
function decidedValue(seats: number, mine: number, reply: boolean, w: Knobs): number {
  for (let seat = 0; seat < seats; seat += 1) weighted[seat] = (points[seat] as number) + (biggest[seat] as number) / 100;
  const margin = leadOf(weighted, seats, mine);
  return margin + (margin > 0 ? w.decided : margin === 0 ? w.decided / 2 : reply ? -w.decided : w.closing);
}

/** Value of a live board for `mine` (after `spread`); `built` is the wall just built or -1. */
function liveValue(board: Board, mine: number, built: number, w: Knobs): number {
  const seats = board.seats;
  const a = built >= 0 ? (near[EDGE_A[built] as number] as number) : -1;
  const b = built >= 0 ? (near[EDGE_B[built] as number] as number) : -1;
  let value =
    leadOf(counts, seats, mine) -
    gaps(board, mine) * w.openBorder +
    (a !== b ? 0 : a === mine ? -w.clutter : a >= 0 ? w.clutter * w.intrude : 0);
  if (w.settled !== 0) value += w.settled * leadOf(points, seats, mine);
  if (w.rivalBorder !== 0) {
    let rival = -1;
    for (let seat = 0; seat < seats; seat += 1) {
      if (seat !== mine && (rival < 0 || (counts[seat] as number) > (counts[rival] as number))) rival = seat;
    }
    value += gaps(board, rival) * w.rivalBorder;
  }
  return value;
}

// evaluate() results
let evalLive = false;
let evalSettled = 0;

/** The expert's `outlook(board, mine, built, reply)`. Sets evalLive and evalSettled. */
function evaluate(board: Board, mine: number, built: number, reply: boolean, w: Knobs): number {
  const live = settle(board);
  evalLive = live;
  evalSettled = points[mine] as number;
  if (!live) return decidedValue(board.seats, mine, reply, w);
  spread(board);
  return liveValue(board, mine, built, w);
}

/** Every seat's outlook with no wall just built (a reading's leaf on three seats). */
function evaluateAll(board: Board, last: number, w: Knobs): number[] {
  const seats = board.seats;
  const values = Array<number>(seats);
  if (!settle(board)) {
    for (let seat = 0; seat < seats; seat += 1) values[seat] = decidedValue(seats, seat, seat !== last, w);
    return values;
  }
  spread(board);
  for (let seat = 0; seat < seats; seat += 1) values[seat] = liveValue(board, seat, -1, w);
  return values;
}

// ---- moves on the one mutable board ----
interface Options {
  n: number;
  from: Int8Array;
  to: Int8Array;
  brk: Int8Array;
  wall: Int8Array;
  live: Uint8Array;
  toll: Float64Array;
  value: Float64Array;
  /** Option indices, best first. */
  order: number[];
}

function apply(board: Board, from: number, to: number, brk: number, wall: number): void {
  if (brk >= 0) board.walls[brk] = 0;
  board.cell[board.cell.indexOf(from)] = to;
  board.occupied[from] = 0;
  board.occupied[to] = 1;
  board.walls[wall] = 1;
}
function undo(board: Board, from: number, to: number, brk: number, wall: number): void {
  board.walls[wall] = 0;
  if (brk >= 0) board.walls[brk] = 1;
  board.cell[board.cell.indexOf(to)] = from;
  board.occupied[to] = 0;
  board.occupied[from] = 1;
}

/** The expert's `prospects(board, seat, true)`: every move and wall, best first by the one-turn reading. */
function options(board: Board, seat: number, w: Knobs): Options {
  settle(board);
  const held = points[seat] as number;
  let sealed = 0;
  for (let s = 0; s < board.seats; s += 1) sealed += points[s] as number;
  const cost = Math.max(w.breakCost, w.breakOpen * (1 - sealed / TOTAL));
  const moves = legalMoves(board, seat);
  const max = moves.length * 4;
  const list: Options = {
    n: 0,
    from: new Int8Array(max),
    to: new Int8Array(max),
    brk: new Int8Array(max),
    wall: new Int8Array(max),
    live: new Uint8Array(max),
    toll: new Float64Array(max),
    value: new Float64Array(max),
    order: [],
  };
  for (const move of moves) {
    for (const wall of openSides(board, move.to, move.brk)) {
      apply(board, move.from, move.to, move.brk, wall);
      const value = evaluate(board, seat, wall, false, w);
      undo(board, move.from, move.to, move.brk, wall);
      const toll = (move.brk >= 0 ? cost : 0) + (evalLive ? Math.max(0, held - evalSettled) * w.cutCost : 0);
      const i = list.n++;
      list.from[i] = move.from;
      list.to[i] = move.to;
      list.brk[i] = move.brk;
      list.wall[i] = wall;
      list.live[i] = evalLive ? 1 : 0;
      list.toll[i] = toll;
      list.value[i] = value - toll;
      list.order.push(i);
    }
  }
  const value = list.value;
  // the expert's stable sort by value, written as a total order
  list.order.sort((x, y) => (value[y] as number) - (value[x] as number) || x - y);
  return list;
}

const turnOf = (list: Options, i: number): Turn => ({
  from: list.from[i] as number,
  to: list.to[i] as number,
  brk: list.brk[i] as number,
  wall: list.wall[i] as number,
});

export interface Ranked {
  turn: Turn;
  value: number;
}

/** Search limits: stop widening when the clock passes `deadline` (performance.now() ms); Infinity reads in full. */
export interface Clock {
  deadline: number;
  /** Set when a reading was cut short. */
  out: boolean;
}

/** The expert's `search` (two seats, alpha-beta over the best few) or `ownLead` (three seats, max^n). */
export function rank(root: Board, seat: number, plies: readonly number[], w: Knobs, clock?: Clock): Ranked[] {
  const board = clone(root);
  return board.seats >= 3 ? ownLead(board, seat, plies, w) : duel(board, seat, plies, w, clock);
}

function duel(board: Board, seat: number, plies: readonly number[], w: Knobs, clock?: Clock): Ranked[] {
  const n = board.seats;
  const ended = (mine: boolean): number => evaluate(board, seat, -1, !mine, w);
  const read = (depth: number, turn: number, low: number, high: number, lastMine: boolean): number => {
    if (depth === plies.length) return ended(lastMine);
    const mover = (seat + turn) % n;
    const mine = mover === seat;
    const list = options(board, mover, w);
    const k = Math.min(plies[depth] as number, list.n);
    if (!k) return read(depth + 1, turn + 1, low, high, lastMine);
    let alpha = low;
    let beta = high;
    let best = mine ? -Infinity : Infinity;
    for (let j = 0; j < k; j += 1) {
      const i = list.order[j] as number;
      const from = list.from[i] as number;
      const to = list.to[i] as number;
      const brk = list.brk[i] as number;
      const wall = list.wall[i] as number;
      apply(board, from, to, brk, wall);
      const value = list.live[i] ? read(depth + 1, turn + 1, alpha, beta, mine) : ended(mine);
      undo(board, from, to, brk, wall);
      if (mine) {
        best = Math.max(best, value - (list.toll[i] as number));
        alpha = Math.max(alpha, best);
      } else {
        best = Math.min(best, value);
        beta = Math.min(beta, best);
      }
      if (alpha >= beta) break;
    }
    return best;
  };
  const list = options(board, seat, w);
  const k = Math.min(plies[0] as number, list.n);
  const ranked: Ranked[] = [];
  let best = -Infinity;
  for (let j = 0; j < k; j += 1) {
    const i = list.order[j] as number;
    if (clock && j > 0 && performance.now() > clock.deadline) {
      clock.out = true;
      break;
    }
    const toll = list.toll[i] as number;
    const from = list.from[i] as number;
    const to = list.to[i] as number;
    const brk = list.brk[i] as number;
    const wall = list.wall[i] as number;
    const low = best === -Infinity ? -Infinity : best + toll - TIE;
    apply(board, from, to, brk, wall);
    const value = (list.live[i] ? read(1, 1, low, Infinity, true) : ended(true)) - toll;
    undo(board, from, to, brk, wall);
    best = Math.max(best, value);
    ranked.push({ turn: turnOf(list, i), value });
  }
  return ranked;
}

function ownLead(board: Board, seat: number, plies: readonly number[], w: Knobs): Ranked[] {
  const n = board.seats;
  const read = (depth: number, turn: number, last: number): number[] => {
    if (depth === plies.length) return evaluateAll(board, last, w);
    const mover = (seat + turn) % n;
    const list = options(board, mover, w);
    const k = Math.min(plies[depth] as number, list.n);
    if (!k) return read(depth + 1, turn + 1, last);
    let best: number[] | null = null;
    for (let j = 0; j < k; j += 1) {
      const i = list.order[j] as number;
      const from = list.from[i] as number;
      const to = list.to[i] as number;
      const brk = list.brk[i] as number;
      const wall = list.wall[i] as number;
      apply(board, from, to, brk, wall);
      const values = (list.live[i] ? read(depth + 1, turn + 1, mover) : evaluateAll(board, mover, w)).slice();
      undo(board, from, to, brk, wall);
      values[mover] = (values[mover] as number) - (list.toll[i] as number);
      if (!best || (values[mover] as number) > (best[mover] as number)) best = values;
    }
    return best as number[];
  };
  const list = options(board, seat, w);
  const k = Math.min(plies[0] as number, list.n);
  const ranked: Ranked[] = [];
  for (let j = 0; j < k; j += 1) {
    const i = list.order[j] as number;
    const from = list.from[i] as number;
    const to = list.to[i] as number;
    const brk = list.brk[i] as number;
    const wall = list.wall[i] as number;
    apply(board, from, to, brk, wall);
    const values = list.live[i] ? read(1, 1, seat) : evaluateAll(board, seat, w);
    undo(board, from, to, brk, wall);
    ranked.push({ turn: turnOf(list, i), value: (values[seat] as number) - (list.toll[i] as number) });
  }
  return ranked;
}

/** The first turn of best value, as the expert picks it. */
export function bestOf(ranked: readonly Ranked[]): Turn {
  let best = -Infinity;
  for (const entry of ranked) best = Math.max(best, entry.value);
  return (ranked.find((entry) => entry.value >= best) as Ranked).turn;
}
