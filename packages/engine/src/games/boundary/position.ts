/* eslint-disable @typescript-eslint/non-nullable-type-assertion-style -- hot-path typed-array reads keep the lab's `as number` casts (T275); the repository bars `!` */
// A Wall Go board as the `expert` tree search reads it (GAMES-14): typed arrays and two-word bitboards, with
// move generation, make and unmake, the one-turn reading and the end of the board. It is a line-for-line port of the
// measured lab search (botlab/games/wall/strategies/mcts.fast.ts with the core tables it reads); a changed order of
// generated turns or a changed tie changes the move, so keep the order of every loop.
//
// Cells are 0..48 (cell = y * 7 + x). Directions are 0 east, 1 south, 2 west, 3 north. An edge between two cells has
// the id of the lower cell for an east side and 49 + the lower cell for a south side. Seats are positions 0..seats-1
// among the seats still playing on this board, in the room's seat order; the lab read two and three seats, and the
// fourth seat of a classic table (T310) is read the same way with one more flood fill and value slot.
// A turn is packed in one int: from | to << 6 | (break + 1) << 12 | wall << 19.
// Cell sets are bitboards: cells 0..27 (rows 1-4) in `lo`, cells 28..48 (rows 5-7) in `hi`.
import type { WallState } from '../boundary.ts';

const SIZE = 7;
export const TOTAL = 49;
const EDGES = 98;
const SQUARE = 0;
const CIRCLE = 1;
const MAX_PAWNS = 8;
/** Seats a board may hold: the four-seat classic table is the largest (GAMES-14). */
export const MAX_SEATS = 4;
const LO = 0x0fffffff;
const HI = 0x1fffff;

/** NEIGHBOR[cell * 4 + direction] is the cell on that side, or -1 off the board. */
const NEIGHBOR = new Int8Array(TOTAL * 4);
/** EDGE[cell * 4 + direction] is the edge on that side, or -1 on the board's rim. */
const EDGE = new Int8Array(TOTAL * 4);
/** The two cells an edge separates, lower first. */
const EDGE_A = new Int8Array(EDGES).fill(-1);
const EDGE_B = new Int8Array(EDGES).fill(-1);
{
  const dx = [1, 0, -1, 0] as const;
  const dy = [0, 1, 0, -1] as const;
  for (let cell = 0; cell < TOTAL; cell += 1) {
    for (let d = 0; d < 4; d += 1) {
      const x = (cell % SIZE) + (dx[d] as number);
      const y = Math.floor(cell / SIZE) + (dy[d] as number);
      const other = x < 0 || y < 0 || x >= SIZE || y >= SIZE ? -1 : y * SIZE + x;
      NEIGHBOR[cell * 4 + d] = other;
      if (other < 0) {
        EDGE[cell * 4 + d] = -1;
        continue;
      }
      const low = Math.min(cell, other);
      const id = Math.abs(cell - other) === 1 ? low : TOTAL + low;
      EDGE[cell * 4 + d] = id;
      EDGE_A[id] = low;
      EDGE_B[id] = Math.max(cell, other);
    }
  }
}

const edgeBetween = (a: number, b: number): number => {
  const low = Math.min(a, b);
  return Math.abs(a - b) === 1 ? low : TOTAL + low;
};

/** The engine's `a:b` name of an edge id. */
export const edgeName = (edge: number): string => `${String(EDGE_A[edge])}:${String(EDGE_B[edge])}`;

export interface Pos {
  /** 98 edges, 1 walled. */
  walls: Uint8Array;
  /** Open sides as bitboards: east lo/hi, west lo/hi, south lo/hi, north lo/hi. */
  open: Int32Array;
  cell: Int8Array;
  owner: Int8Array;
  kind: Int8Array;
  /** Pawn index on each cell, -1 empty. */
  at: Int8Array;
  /** 1 while the seat still holds its break. */
  brk: Uint8Array;
  /** Each seat's place in the placement order: the last tiebreak of a finished board. */
  lead: Int8Array;
  np: number;
  seats: number;
  turn: number;
  /** Walls standing. */
  nw: number;
  /** The season 2 rules (GAMES-14): moves of 0 to 2 squares, a break beside an own pawn, mixed stuck areas count occupied squares. */
  classic: boolean;
}

export function newPos(): Pos {
  return {
    walls: new Uint8Array(EDGES),
    open: new Int32Array(8),
    cell: new Int8Array(MAX_PAWNS),
    owner: new Int8Array(MAX_PAWNS),
    kind: new Int8Array(MAX_PAWNS),
    at: new Int8Array(TOTAL).fill(-1),
    brk: new Uint8Array(MAX_SEATS),
    lead: new Int8Array(MAX_SEATS),
    np: 0,
    seats: 2,
    turn: 0,
    nw: 0,
    classic: false,
  };
}

function setSide(open: Int32Array, k: number, c: number, on: boolean): void {
  const idx = k + (c >= 28 ? 1 : 0);
  const bit = 1 << (c >= 28 ? c - 28 : c);
  open[idx] = on ? (open[idx] as number) | bit : (open[idx] as number) & ~bit;
}

function setEdge(open: Int32Array, e: number, on: boolean): void {
  if (e < TOTAL) {
    setSide(open, 0, e, on);
    setSide(open, 2, e + 1, on);
  } else {
    setSide(open, 4, e - TOTAL, on);
    setSide(open, 6, e - TOTAL + 7, on);
  }
}

/** Seat ids still playing on the current board, in seat order: search seat i is ids[i]. */
export const playingIds = (game: WallState): string[] =>
  game.seats.filter((seat) => !seat.left && seat.id !== game.survivor).map((seat) => seat.id);

/** The current board of a game in its move phase, as the search reads it. */
export function fromState(game: WallState, ids: readonly string[]): Pos {
  const p = newPos();
  for (const wall of game.walls) {
    const [a, b] = wall.split(':').map(Number) as [number, number];
    p.walls[edgeBetween(a, b)] = 1;
  }
  p.nw = 0;
  for (let e = 0; e < EDGES; e += 1) p.nw += p.walls[e] === 1 ? 1 : 0;
  for (let c = 0; c < TOTAL; c += 1) {
    for (let d = 0; d < 4; d += 1) {
      const e = EDGE[c * 4 + d] as number;
      if (e >= 0 && p.walls[e] !== 1) {
        setSide(p.open, d === 0 ? 0 : d === 2 ? 2 : d === 1 ? 4 : 6, c, true);
      }
    }
  }
  p.np = game.pieces.length;
  game.pieces.forEach((piece, i) => {
    p.cell[i] = piece.cell;
    p.owner[i] = ids.indexOf(piece.id);
    p.kind[i] = piece.kind === 'circle' ? CIRCLE : SQUARE;
    p.at[piece.cell] = i;
  });
  p.seats = ids.length;
  p.classic = game.variant === 'classic';
  for (let s = 0; s < MAX_SEATS; s += 1) {
    const id = ids[s];
    p.brk[s] = id !== undefined && game.seats.find((seat) => seat.id === id)?.breaker ? 1 : 0;
    p.lead[s] = id === undefined ? s : game.setup.indexOf(id);
  }
  p.turn = ids.indexOf(game.seats[game.index]?.id ?? '');
  return p;
}

export function copyPos(src: Pos, dst: Pos): void {
  dst.walls.set(src.walls);
  dst.open.set(src.open);
  dst.cell.set(src.cell);
  dst.owner.set(src.owner);
  dst.kind.set(src.kind);
  dst.at.set(src.at);
  dst.brk.set(src.brk);
  dst.lead.set(src.lead);
  dst.np = src.np;
  dst.seats = src.seats;
  dst.turn = src.turn;
  dst.nw = src.nw;
  dst.classic = src.classic;
}

export const turnFrom = (t: number): number => t & 63;
export const turnTo = (t: number): number => (t >> 6) & 63;
/** The edge the turn's move breaks, or -1. */
export const turnBreak = (t: number): number => ((t >> 12) & 127) - 1;
export const turnWall = (t: number): number => (t >> 19) & 127;

function addWalls(
  walls: Uint8Array,
  from: number,
  to: number,
  brk: number,
  out: Int32Array,
  n: number,
): number {
  const base = to * 4;
  let count = n;
  for (let d = 0; d < 4; d += 1) {
    const e = EDGE[base + d] as number;
    if (e >= 0 && (walls[e] === 0 || e === brk)) {
      out[count] = from | (to << 6) | ((brk + 1) << 12) | (e << 19);
      count += 1;
    }
  }
  return count;
}

/** Turns a classic seat may have at most; a board never offers more, the cap only guards the buffer. */
const CLASSIC_TURNS = 1000;

/**
 * Every classic turn of the seat (GAMES-14 season 2 rules): an optional break of a wall beside an own pawn (once a
 * board), then a move of 0, 1 or 2 squares (two straight or with one turn, never through a pawn or a wall), then a
 * wall on an open edge of the destination square. Pawn kinds do not matter.
 */
function genClassic(p: Pos, seat: number, out: Int32Array): number {
  const { walls, at } = p;
  const breaks: number[] = [-1];
  if (p.brk[seat] === 1) {
    for (let i = 0; i < p.np; i += 1) {
      if (p.owner[i] !== seat) continue;
      for (let d = 0; d < 4; d += 1) {
        const e = EDGE[(p.cell[i] as number) * 4 + d] as number;
        if (e >= 0 && walls[e] === 1 && !breaks.includes(e)) breaks.push(e);
      }
    }
  }
  let n = 0;
  for (const brk of breaks) {
    if (brk >= 0) walls[brk] = 0;
    for (let i = 0; i < p.np; i += 1) {
      if (p.owner[i] !== seat) continue;
      const from = p.cell[i] as number;
      n = addWalls(walls, from, from, brk, out, n);
      let seenLo = 0;
      let seenHi = 0;
      for (let d = 0; d < 4; d += 1) {
        const mid = NEIGHBOR[from * 4 + d] as number;
        if (mid < 0 || (at[mid] as number) >= 0 || walls[EDGE[from * 4 + d] as number] === 1) {
          continue;
        }
        n = addWalls(walls, from, mid, brk, out, n);
        for (let k = 0; k < 3; k += 1) {
          const d1 = (d + k + 3) & 3; // turn one way, straight on, turn the other way
          const to = NEIGHBOR[mid * 4 + d1] as number;
          if (to < 0 || (at[to] as number) >= 0 || walls[EDGE[mid * 4 + d1] as number] === 1) {
            continue;
          }
          if (to < 28) {
            if ((seenLo & (1 << to)) !== 0) continue;
            seenLo |= 1 << to;
          } else {
            if ((seenHi & (1 << (to - 28))) !== 0) continue;
            seenHi |= 1 << (to - 28);
          }
          n = addWalls(walls, from, to, brk, out, n);
        }
      }
    }
    if (brk >= 0) walls[brk] = 1;
  }
  return Math.min(n, CLASSIC_TURNS);
}

/** Every turn (move and wall) of the seat, written to `out`; returns the count. */
export function genTurns(p: Pos, seat: number, out: Int32Array): number {
  if (p.classic) return genClassic(p, seat, out);
  const { walls, at } = p;
  const canBreak = p.brk[seat] === 1;
  let n = 0;
  for (let i = 0; i < p.np; i += 1) {
    if (p.owner[i] !== seat) continue;
    const from = p.cell[i] as number;
    const square = p.kind[i] === SQUARE;
    // destinations this round pawn already reached without a break, as a bitboard (the lab's stamp array)
    let seenLo = 0;
    let seenHi = 0;
    for (let d = 0; d < 4; d += 1) {
      const mid = NEIGHBOR[from * 4 + d] as number;
      if (mid < 0 || (at[mid] as number) >= 0) continue;
      const e1 = EDGE[from * 4 + d] as number;
      const w1 = walls[e1] === 1;
      if (!w1 || canBreak) n = addWalls(walls, from, mid, w1 ? e1 : -1, out, n);
      if (square) {
        const to = NEIGHBOR[mid * 4 + d] as number;
        if (to < 0 || (at[to] as number) >= 0) continue;
        const e2 = EDGE[mid * 4 + d] as number;
        const w2 = walls[e2] === 1;
        if (w1 && w2) continue;
        const brk = w1 ? e1 : w2 ? e2 : -1;
        if (brk >= 0 && !canBreak) continue;
        n = addWalls(walls, from, to, brk, out, n);
      } else {
        for (let k = 1; k <= 3; k += 2) {
          const d1 = (d + k) & 3;
          const to = NEIGHBOR[mid * 4 + d1] as number;
          if (to < 0 || (at[to] as number) >= 0) continue;
          const e2 = EDGE[mid * 4 + d1] as number;
          const w2 = walls[e2] === 1;
          if (w1 && w2) continue;
          const brk = w1 ? e1 : w2 ? e2 : -1;
          if (brk >= 0 && !canBreak) continue;
          if (brk < 0) {
            if (to < 28) {
              if ((seenLo & (1 << to)) !== 0) continue;
              seenLo |= 1 << to;
            } else {
              if ((seenHi & (1 << (to - 28))) !== 0) continue;
              seenHi |= 1 << (to - 28);
            }
          }
          n = addWalls(walls, from, to, brk, out, n);
        }
      }
    }
  }
  return n;
}

/** Plays a turn's move and wall in place (the turn bookkeeping is `advance`). */
export function make(p: Pos, t: number): void {
  const from = turnFrom(t);
  const to = turnTo(t);
  const brk = turnBreak(t);
  const wall = turnWall(t);
  const i = p.at[from] as number;
  if (brk >= 0) {
    p.walls[brk] = 0;
    setEdge(p.open, brk, true);
    p.brk[p.owner[i] as number] = 0;
  }
  p.cell[i] = to;
  p.at[from] = -1;
  p.at[to] = i;
  p.walls[wall] = 1;
  setEdge(p.open, wall, false);
  p.nw += brk >= 0 ? 0 : 1;
}

export function unmake(p: Pos, t: number): void {
  const from = turnFrom(t);
  const to = turnTo(t);
  const brk = turnBreak(t);
  const wall = turnWall(t);
  const i = p.at[to] as number;
  p.walls[wall] = 0;
  setEdge(p.open, wall, true);
  p.nw -= brk >= 0 ? 0 : 1;
  if (brk >= 0) {
    p.walls[brk] = 1;
    setEdge(p.open, brk, false);
    p.brk[p.owner[i] as number] = 1;
  }
  p.cell[i] = from;
  p.at[to] = -1;
  p.at[from] = i;
}

const popcount = (v: number): number => {
  let x = v - ((v >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return Math.imul(x, 0x01010101) >>> 24;
};

// Module-level scratch of the scans below, kept for speed. Every buffer is fully written for the seats on the board
// by the call that fills it (`scan`, `mobility`, `settle`) before anything reads it, so no value carries from one
// search call to the next.

/** Cells each seat reaches first or ties for, lo/hi per seat. */
const RCH = new Int32Array(MAX_SEATS * 2);
/** Pawn cells of each seat, lo/hi per seat. */
const PAWN = new Int32Array(MAX_SEATS * 2);
/** Cells each seat reaches strictly first by walking distance (walls respected, pawns ignored), set by `scan`. */
export const CNT = new Int32Array(MAX_SEATS);

/** Fills RCH, PAWN and CNT. */
function scan(p: Pos): void {
  const o = p.open;
  const EL = o[0] as number;
  const EH = o[1] as number;
  const WL = o[2] as number;
  const WH = o[3] as number;
  const SL = o[4] as number;
  const SH = o[5] as number;
  const NL = o[6] as number;
  const NH = o[7] as number;
  let f0l = 0;
  let f0h = 0;
  let f1l = 0;
  let f1h = 0;
  let f2l = 0;
  let f2h = 0;
  let f3l = 0;
  let f3h = 0;
  for (let i = 0; i < p.np; i += 1) {
    const c = p.cell[i] as number;
    const s = p.owner[i] as number;
    if (c < 28) {
      const b = 1 << c;
      if (s === 0) f0l |= b;
      else if (s === 1) f1l |= b;
      else if (s === 2) f2l |= b;
      else f3l |= b;
    } else {
      const b = 1 << (c - 28);
      if (s === 0) f0h |= b;
      else if (s === 1) f1h |= b;
      else if (s === 2) f2h |= b;
      else f3h |= b;
    }
  }
  PAWN[0] = f0l;
  PAWN[1] = f0h;
  PAWN[2] = f1l;
  PAWN[3] = f1h;
  PAWN[4] = f2l;
  PAWN[5] = f2h;
  PAWN[6] = f3l;
  PAWN[7] = f3h;
  let vl = f0l | f1l | f2l | f3l;
  let vh = f0h | f1h | f2h | f3h;
  let o0l = f0l;
  let o0h = f0h;
  let o1l = f1l;
  let o1h = f1h;
  let o2l = f2l;
  let o2h = f2h;
  let o3l = f3l;
  let o3h = f3h;
  let r0l = f0l;
  let r0h = f0h;
  let r1l = f1l;
  let r1h = f1h;
  let r2l = f2l;
  let r2h = f2h;
  let r3l = f3l;
  let r3h = f3h;
  const three = p.seats >= 3;
  const four = p.seats === 4;
  for (;;) {
    let n0l =
      ((f0l & EL) << 1) |
      ((f0l & WL) >>> 1) |
      (((f0l & SL) << 7) & LO) |
      ((f0l & NL) >>> 7) |
      ((f0h & NH & 0x7f) << 21);
    let n0h =
      ((f0h & EH) << 1) |
      ((f0h & WH) >>> 1) |
      ((f0l & SL) >>> 21) |
      ((f0h & SH) << 7) |
      ((f0h & NH) >>> 7);
    let n1l =
      ((f1l & EL) << 1) |
      ((f1l & WL) >>> 1) |
      (((f1l & SL) << 7) & LO) |
      ((f1l & NL) >>> 7) |
      ((f1h & NH & 0x7f) << 21);
    let n1h =
      ((f1h & EH) << 1) |
      ((f1h & WH) >>> 1) |
      ((f1l & SL) >>> 21) |
      ((f1h & SH) << 7) |
      ((f1h & NH) >>> 7);
    n0l &= ~vl;
    n0h &= ~vh;
    n1l &= ~vl;
    n1h &= ~vh;
    let n2l = 0;
    let n2h = 0;
    if (three) {
      n2l =
        ((f2l & EL) << 1) |
        ((f2l & WL) >>> 1) |
        (((f2l & SL) << 7) & LO) |
        ((f2l & NL) >>> 7) |
        ((f2h & NH & 0x7f) << 21);
      n2h =
        ((f2h & EH) << 1) |
        ((f2h & WH) >>> 1) |
        ((f2l & SL) >>> 21) |
        ((f2h & SH) << 7) |
        ((f2h & NH) >>> 7);
      n2l &= ~vl;
      n2h &= ~vh;
    }
    let n3l = 0;
    let n3h = 0;
    if (four) {
      n3l =
        ((f3l & EL) << 1) |
        ((f3l & WL) >>> 1) |
        (((f3l & SL) << 7) & LO) |
        ((f3l & NL) >>> 7) |
        ((f3h & NH & 0x7f) << 21);
      n3h =
        ((f3h & EH) << 1) |
        ((f3h & WH) >>> 1) |
        ((f3l & SL) >>> 21) |
        ((f3h & SH) << 7) |
        ((f3h & NH) >>> 7);
      n3l &= ~vl;
      n3h &= ~vh;
    }
    if ((n0l | n0h | n1l | n1h | n2l | n2h | n3l | n3h) === 0) break;
    o0l |= n0l & ~n1l & ~n2l & ~n3l;
    o0h |= n0h & ~n1h & ~n2h & ~n3h;
    o1l |= n1l & ~n0l & ~n2l & ~n3l;
    o1h |= n1h & ~n0h & ~n2h & ~n3h;
    o2l |= n2l & ~n0l & ~n1l & ~n3l;
    o2h |= n2h & ~n0h & ~n1h & ~n3h;
    o3l |= n3l & ~n0l & ~n1l & ~n2l;
    o3h |= n3h & ~n0h & ~n1h & ~n2h;
    vl |= n0l | n1l | n2l | n3l;
    vh |= n0h | n1h | n2h | n3h;
    r0l |= n0l;
    r0h |= n0h;
    r1l |= n1l;
    r1h |= n1h;
    r2l |= n2l;
    r2h |= n2h;
    r3l |= n3l;
    r3h |= n3h;
    f0l = n0l;
    f0h = n0h;
    f1l = n1l;
    f1h = n1h;
    f2l = n2l;
    f2h = n2h;
    f3l = n3l;
    f3h = n3h;
  }
  RCH[0] = r0l;
  RCH[1] = r0h;
  RCH[2] = r1l;
  RCH[3] = r1h;
  RCH[4] = r2l;
  RCH[5] = r2h;
  RCH[6] = r3l;
  RCH[7] = r3h;
  CNT[0] = popcount(o0l) + popcount(o0h);
  CNT[1] = popcount(o1l) + popcount(o1h);
  CNT[2] = three ? popcount(o2l) + popcount(o2h) : 0;
  CNT[3] = four ? popcount(o3l) + popcount(o3h) : 0;
}

// Regions for the final count.
const REG = new Int8Array(TOTAL);
const RSIZE = new Int8Array(TOTAL);
const RMASK = new Uint8Array(TOTAL);
const QUEUE = new Int8Array(TOTAL);
/** Pawns of each seat standing in each area, classic boards only. */
const OCCUPIED = new Int8Array(TOTAL * MAX_SEATS);

/** Final points and largest area per seat, set by `advance` when the board ends. */
const POINTS = new Int32Array(MAX_SEATS);
const BIGGEST = new Int32Array(MAX_SEATS);

function settle(p: Pos): void {
  const walls = p.walls;
  REG.fill(-1);
  let count = 0;
  for (let first = 0; first < TOTAL; first += 1) {
    if ((REG[first] as number) >= 0) continue;
    let head = 0;
    let tail = 0;
    QUEUE[tail] = first;
    tail += 1;
    REG[first] = count;
    while (head < tail) {
      const c = QUEUE[head] as number;
      head += 1;
      const b = c * 4;
      for (let d = 0; d < 4; d += 1) {
        const to = NEIGHBOR[b + d] as number;
        if (to < 0 || (REG[to] as number) >= 0 || walls[EDGE[b + d] as number] === 1) continue;
        REG[to] = count;
        QUEUE[tail] = to;
        tail += 1;
      }
    }
    RSIZE[count] = tail;
    RMASK[count] = 0;
    count += 1;
  }
  for (let i = 0; i < p.np; i += 1) {
    const r = REG[p.cell[i] as number] as number;
    RMASK[r] = (RMASK[r] as number) | (1 << (p.owner[i] as number));
  }
  POINTS.fill(0);
  BIGGEST.fill(0);
  for (let r = 0; r < count; r += 1) {
    const m = RMASK[r] as number;
    if (m === 0 || (m & (m - 1)) !== 0) continue;
    const s = m === 1 ? 0 : m === 2 ? 1 : m === 4 ? 2 : 3;
    const size = RSIZE[r] as number;
    POINTS[s] = (POINTS[s] as number) + size;
    if (size > (BIGGEST[s] as number)) BIGGEST[s] = size;
  }
  if (!p.classic) return;
  // classic: pawns of several seats stuck in one area count only the squares they stand on
  OCCUPIED.fill(0);
  for (let i = 0; i < p.np; i += 1) {
    const r = REG[p.cell[i] as number] as number;
    const m = RMASK[r] as number;
    if ((m & (m - 1)) !== 0) {
      const at = r * MAX_SEATS + (p.owner[i] as number);
      OCCUPIED[at] = (OCCUPIED[at] as number) + 1;
    }
  }
  for (let r = 0; r < count; r += 1) {
    for (let s = 0; s < p.seats; s += 1) {
      const held = OCCUPIED[r * MAX_SEATS + s] as number;
      POINTS[s] = (POINTS[s] as number) + held;
      if (held > (BIGGEST[s] as number)) BIGGEST[s] = held;
    }
  }
}

// One step from a cell set over open edges (the set itself not included), into xl/xh.
let xl = 0;
let xh = 0;
function step(o: Int32Array, fl: number, fh: number): void {
  xl =
    ((fl & (o[0] as number)) << 1) |
    ((fl & (o[2] as number)) >>> 1) |
    (((fl & (o[4] as number)) << 7) & LO) |
    ((fl & (o[6] as number)) >>> 7) |
    ((fh & (o[7] as number) & 0x7f) << 21);
  xh =
    ((fh & (o[1] as number)) << 1) |
    ((fh & (o[3] as number)) >>> 1) |
    ((fl & (o[4] as number)) >>> 21) |
    ((fh & (o[5] as number)) << 7) |
    ((fh & (o[7] as number)) >>> 7);
}

// Sides that exist on the board (for a seat holding its break, every side is passable).
const ANY = new Int32Array(8);
for (let c = 0; c < TOTAL; c += 1) {
  for (let d = 0; d < 4; d += 1) {
    if ((EDGE[c * 4 + d] as number) >= 0) {
      setSide(ANY, d === 0 ? 0 : d === 2 ? 2 : d === 1 ? 4 : 6, c, true);
    }
  }
}

/** Cells from which a pawn could step to an empty neighbour: lo/hi over open sides, then lo/hi over any side. */
const MOB = new Int32Array(4);
function mobility(p: Pos, needAny: boolean): void {
  const el =
    ~((PAWN[0] as number) | (PAWN[2] as number) | (PAWN[4] as number) | (PAWN[6] as number)) & LO;
  const eh =
    ~((PAWN[1] as number) | (PAWN[3] as number) | (PAWN[5] as number) | (PAWN[7] as number)) & HI;
  const eastL = el >>> 1;
  const eastH = eh >>> 1;
  const westL = (el << 1) & LO;
  const westH = (eh << 1) & HI;
  const southL = (el >>> 7) | ((eh & 0x7f) << 21);
  const southH = eh >>> 7;
  const northL = (el << 7) & LO;
  const northH = ((eh << 7) | (el >>> 21)) & HI;
  let o = p.open;
  MOB[0] =
    ((o[0] as number) & eastL) |
    ((o[2] as number) & westL) |
    ((o[4] as number) & southL) |
    ((o[6] as number) & northL);
  MOB[1] =
    ((o[1] as number) & eastH) |
    ((o[3] as number) & westH) |
    ((o[5] as number) & southH) |
    ((o[7] as number) & northH);
  if (needAny) {
    o = ANY;
    MOB[2] =
      ((o[0] as number) & eastL) |
      ((o[2] as number) & westL) |
      ((o[4] as number) & southL) |
      ((o[6] as number) & northL);
    MOB[3] =
      ((o[1] as number) & eastH) |
      ((o[3] as number) & westH) |
      ((o[5] as number) & southH) |
      ((o[7] as number) & northH);
  }
}

/** Whether the seat has a move (needs a fresh `scan` and `mobility`). */
function seatMobile(p: Pos, s: number): boolean {
  // a classic seat may stay put: any own pawn with a side to wall (or a wall to break) has a turn
  if (p.classic) {
    for (let i = 0; i < p.np; i += 1) {
      if (p.owner[i] !== s) continue;
      for (let d = 0; d < 4; d += 1) {
        const e = EDGE[(p.cell[i] as number) * 4 + d] as number;
        if (e >= 0 && (p.walls[e] === 0 || p.brk[s] === 1)) return true;
      }
    }
    return false;
  }
  const k = p.brk[s] === 1 ? 2 : 0;
  return (
    (((PAWN[s * 2] as number) & (MOB[k] as number)) |
      ((PAWN[s * 2 + 1] as number) & (MOB[k + 1] as number))) !==
    0
  );
}

/** Whether rivals share an area in which one of their pawns can move (needs a fresh `scan` and `mobility`). */
function contested(p: Pos): boolean {
  const o = p.open;
  const r0l = RCH[0] as number;
  const r0h = RCH[1] as number;
  const r1l = RCH[2] as number;
  const r1h = RCH[3] as number;
  // contact cells: reached first by two seats, or next to a cell reached first by another seat
  step(o, r0l, r0h);
  let cl = (r0l & r1l) | (xl & r1l);
  let ch = (r0h & r1h) | (xh & r1h);
  if (p.seats >= 3) {
    const r2l = RCH[4] as number;
    const r2h = RCH[5] as number;
    cl |= (r0l & r2l) | (r1l & r2l) | (xl & r2l);
    ch |= (r0h & r2h) | (r1h & r2h) | (xh & r2h);
    step(o, r1l, r1h);
    cl |= xl & r2l;
    ch |= xh & r2h;
    if (p.seats === 4) {
      const r3l = RCH[6] as number;
      const r3h = RCH[7] as number;
      cl |= (r0l & r3l) | (r1l & r3l) | (r2l & r3l) | (xl & r3l);
      ch |= (r0h & r3h) | (r1h & r3h) | (r2h & r3h) | (xh & r3h);
      step(o, r0l, r0h);
      cl |= xl & r3l;
      ch |= xh & r3h;
      step(o, r2l, r2h);
      cl |= xl & r3l;
      ch |= xh & r3h;
    }
  }
  if ((cl | ch) === 0) return false;
  let ml = 0;
  let mh = 0;
  for (let s = 0; s < p.seats; s += 1) {
    const k = p.brk[s] === 1 ? 2 : 0;
    ml |= (PAWN[s * 2] as number) & (MOB[k] as number);
    mh |= (PAWN[s * 2 + 1] as number) & (MOB[k + 1] as number);
  }
  if ((ml | mh) === 0) return false;
  for (;;) {
    if (((cl & ml) | (ch & mh)) !== 0) return true;
    step(o, cl, ch);
    const nl = cl | xl;
    const nh = ch | xh;
    if (nl === cl && nh === ch) return false;
    cl = nl;
    ch = nh;
  }
}

/**
 * After `mover` played: scans the board (CNT), then returns -1 when the board is over (`resultValues` reads it),
 * else the next seat to move. Also sets p.turn.
 */
export function advance(p: Pos, mover: number): number {
  scan(p);
  mobility(p, p.brk[0] === 1 || p.brk[1] === 1 || p.brk[2] === 1 || p.brk[3] === 1);
  if (contested(p)) {
    for (let next = 1; next <= p.seats; next += 1) {
      const s = (mover + next) % p.seats;
      if (seatMobile(p, s)) {
        p.turn = s;
        return s;
      }
    }
  }
  settle(p);
  p.turn = -1;
  return -1;
}

/**
 * The value per seat of the board the last `advance` ended: 1 for the winner by cells, then largest area, then
 * placement order; a two-seat tie in cells and largest area is 0.5 each. On a season 2 table of three or four seats
 * every seat tied for first in cells and largest area gets 0.5, as the game shares the win (GAMES-14).
 */
export function resultValues(p: Pos, out: Float64Array): void {
  if (p.classic && p.seats >= 3) {
    let top = 0;
    for (let s = 1; s < p.seats; s += 1) {
      const ps = POINTS[s] as number;
      const pb = POINTS[top] as number;
      if (ps > pb || (ps === pb && (BIGGEST[s] as number) > (BIGGEST[top] as number))) top = s;
    }
    let winners = 0;
    for (let s = 0; s < p.seats; s += 1) {
      const tied = POINTS[s] === POINTS[top] && BIGGEST[s] === BIGGEST[top];
      out[s] = tied ? 1 : 0;
      if (tied) winners += 1;
    }
    if (winners > 1) for (let s = 0; s < p.seats; s += 1) if (out[s] === 1) out[s] = 0.5;
    return;
  }
  let best = 0;
  for (let s = 1; s < p.seats; s += 1) {
    const ps = POINTS[s] as number;
    const pb = POINTS[best] as number;
    if (
      ps > pb ||
      (ps === pb &&
        ((BIGGEST[s] as number) > (BIGGEST[best] as number) ||
          (BIGGEST[s] === BIGGEST[best] && (p.lead[s] as number) < (p.lead[best] as number))))
    )
      best = s;
  }
  for (let s = 0; s < p.seats; s += 1) out[s] = s === best ? 1 : 0;
  if (p.seats === 2 && POINTS[0] === POINTS[1] && BIGGEST[0] === BIGGEST[1]) {
    out[0] = 0.5;
    out[1] = 0.5;
  }
}
