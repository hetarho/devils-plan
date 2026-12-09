// Fast position, move generation, end detection and evaluation for the `mcts` entry. Same rules as core.ts (checked
// against it by mcts.scratch/check.ts), written over typed arrays with no allocation in the hot paths.
//
// A turn is packed in one int: from | to << 6 | (brk + 1) << 12 | wall << 19.
// Cell sets are two-word bitboards: cells 0..27 (rows 1-4) in `lo`, cells 28..48 (rows 5-7) in `hi`.
import { EDGE, NEIGHBOR, SQUARE, TOTAL, type Board, type Turn } from '../core.ts';

export const MAXP = 8;
const LO = 0x0fffffff;
const HI = 0x1fffff;

export interface Pos {
  walls: Uint8Array; // 98 edges, 1 walled
  /** Open sides as bitboards: east lo/hi, west lo/hi, south lo/hi, north lo/hi. */
  open: Int32Array;
  cell: Int8Array; // pawn cells
  owner: Int8Array;
  kind: Int8Array;
  at: Int8Array; // pawn index on each cell, -1 empty
  brk: Uint8Array; // 1 while the seat still holds its break
  lead: Int8Array;
  np: number;
  seats: number;
  turn: number;
  duel: boolean;
  /** Walls standing. */
  nw: number;
}

export function newPos(): Pos {
  return {
    walls: new Uint8Array(98),
    open: new Int32Array(8),
    cell: new Int8Array(MAXP),
    owner: new Int8Array(MAXP),
    kind: new Int8Array(MAXP),
    at: new Int8Array(TOTAL).fill(-1),
    brk: new Uint8Array(3),
    lead: new Int8Array(3),
    np: 0,
    seats: 2,
    turn: 0,
    duel: true,
    nw: 0,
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

export function fromBoard(board: Board, p: Pos = newPos()): Pos {
  p.walls.set(board.walls);
  p.nw = 0;
  for (let e = 0; e < 98; e += 1) p.nw += board.walls[e] === 1 ? 1 : 0;
  p.open.fill(0);
  for (let c = 0; c < TOTAL; c += 1) {
    for (let d = 0; d < 4; d += 1) {
      const e = EDGE[c * 4 + d] as number;
      if (e >= 0 && board.walls[e] !== 1) setSide(p.open, d === 0 ? 0 : d === 2 ? 2 : d === 1 ? 4 : 6, c, true);
    }
  }
  p.at.fill(-1);
  p.np = board.cell.length;
  for (let i = 0; i < p.np; i += 1) {
    p.cell[i] = board.cell[i] as number;
    p.owner[i] = board.owner[i] as number;
    p.kind[i] = board.kind[i] as number;
    p.at[board.cell[i] as number] = i;
  }
  p.seats = board.seats;
  for (let s = 0; s < 3; s += 1) {
    p.brk[s] = board.breaker[s] ? 1 : 0;
    p.lead[s] = (board.lead[s] as number | undefined) ?? s;
  }
  p.turn = board.turn;
  p.duel = board.duel;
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
  dst.duel = src.duel;
  dst.nw = src.nw;
}

export const enc = (from: number, to: number, brk: number, wall: number): number =>
  from | (to << 6) | ((brk + 1) << 12) | (wall << 19);
export const tFrom = (t: number): number => t & 63;
export const tTo = (t: number): number => (t >> 6) & 63;
export const tBrk = (t: number): number => ((t >> 12) & 127) - 1;
export const tWall = (t: number): number => (t >> 19) & 127;
export const toTurn = (t: number): Turn => ({ from: tFrom(t), to: tTo(t), brk: tBrk(t), wall: tWall(t) });
export const fromTurn = (turn: Turn): number =>
  enc(turn.from as number, turn.to as number, turn.brk ?? -1, turn.wall as number);

const stamp = new Int32Array(TOTAL);
let stampNow = 1;

function addWalls(walls: Uint8Array, from: number, to: number, brk: number, out: Int32Array, n: number): number {
  const base = to * 4;
  for (let d = 0; d < 4; d += 1) {
    const e = EDGE[base + d] as number;
    if (e >= 0 && (walls[e] === 0 || e === brk)) out[n++] = from | (to << 6) | ((brk + 1) << 12) | (e << 19);
  }
  return n;
}

/** Every turn (move and wall) of the seat, written to `out`; returns the count. */
export function genTurns(p: Pos, seat: number, out: Int32Array): number {
  const { walls, at } = p;
  const canBreak = p.brk[seat] === 1;
  let n = 0;
  for (let i = 0; i < p.np; i += 1) {
    if (p.owner[i] !== seat) continue;
    const from = p.cell[i] as number;
    const square = p.kind[i] === SQUARE;
    stampNow += 1;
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
            if (stamp[to] === stampNow) continue;
            stamp[to] = stampNow;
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
  const from = t & 63;
  const to = (t >> 6) & 63;
  const brk = ((t >> 12) & 127) - 1;
  const wall = (t >> 19) & 127;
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
  const from = t & 63;
  const to = (t >> 6) & 63;
  const brk = ((t >> 12) & 127) - 1;
  const wall = (t >> 19) & 127;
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

export function pawnCanMove(p: Pos, i: number): boolean {
  const from = p.cell[i] as number;
  const canBreak = p.brk[p.owner[i] as number] === 1;
  for (let d = 0; d < 4; d += 1) {
    const mid = NEIGHBOR[from * 4 + d] as number;
    if (mid < 0 || (p.at[mid] as number) >= 0) continue;
    if (canBreak || p.walls[EDGE[from * 4 + d] as number] === 0) return true;
  }
  return false;
}

export function seatCanMove(p: Pos, seat: number): boolean {
  for (let i = 0; i < p.np; i += 1) if (p.owner[i] === seat && pawnCanMove(p, i)) return true;
  return false;
}

export const popcount = (v: number): number => {
  let x = v - ((v >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return Math.imul(x, 0x01010101) >>> 24;
};

// ---- One scan: who reaches each cell first, and which cells each seat can reach at all --------------------------

/** Cells each seat reaches strictly first by walking distance (walls respected, pawns ignored): lo, hi per seat. */
export const OWN = new Int32Array(6);
/** Cells each seat reaches first or ties for (every reachable cell is in at least one). */
export const RCH = new Int32Array(6);
/** Pawn cells of each seat. */
export const PAWN = new Int32Array(6);
/** OWN counts, and open edges between a seat's OWN cells and anything else. */
export const CNT = new Int32Array(3);
export const GAPS = new Int32Array(3);

/** Fills OWN, RCH, CNT and GAPS. */
export function scan(p: Pos): void {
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
  for (let i = 0; i < p.np; i += 1) {
    const c = p.cell[i] as number;
    const s = p.owner[i] as number;
    if (c < 28) {
      const b = 1 << c;
      if (s === 0) f0l |= b;
      else if (s === 1) f1l |= b;
      else f2l |= b;
    } else {
      const b = 1 << (c - 28);
      if (s === 0) f0h |= b;
      else if (s === 1) f1h |= b;
      else f2h |= b;
    }
  }
  PAWN[0] = f0l;
  PAWN[1] = f0h;
  PAWN[2] = f1l;
  PAWN[3] = f1h;
  PAWN[4] = f2l;
  PAWN[5] = f2h;
  let vl = f0l | f1l | f2l;
  let vh = f0h | f1h | f2h;
  let o0l = f0l;
  let o0h = f0h;
  let o1l = f1l;
  let o1h = f1h;
  let o2l = f2l;
  let o2h = f2h;
  let r0l = f0l;
  let r0h = f0h;
  let r1l = f1l;
  let r1h = f1h;
  let r2l = f2l;
  let r2h = f2h;
  const three = p.seats === 3;
  for (;;) {
    let n0l =
      ((f0l & EL) << 1) | ((f0l & WL) >>> 1) | (((f0l & SL) << 7) & LO) | ((f0l & NL) >>> 7) | ((f0h & NH & 0x7f) << 21);
    let n0h = ((f0h & EH) << 1) | ((f0h & WH) >>> 1) | ((f0l & SL) >>> 21) | ((f0h & SH) << 7) | ((f0h & NH) >>> 7);
    let n1l =
      ((f1l & EL) << 1) | ((f1l & WL) >>> 1) | (((f1l & SL) << 7) & LO) | ((f1l & NL) >>> 7) | ((f1h & NH & 0x7f) << 21);
    let n1h = ((f1h & EH) << 1) | ((f1h & WH) >>> 1) | ((f1l & SL) >>> 21) | ((f1h & SH) << 7) | ((f1h & NH) >>> 7);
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
      n2h = ((f2h & EH) << 1) | ((f2h & WH) >>> 1) | ((f2l & SL) >>> 21) | ((f2h & SH) << 7) | ((f2h & NH) >>> 7);
      n2l &= ~vl;
      n2h &= ~vh;
    }
    if ((n0l | n0h | n1l | n1h | n2l | n2h) === 0) break;
    o0l |= n0l & ~n1l & ~n2l;
    o0h |= n0h & ~n1h & ~n2h;
    o1l |= n1l & ~n0l & ~n2l;
    o1h |= n1h & ~n0h & ~n2h;
    o2l |= n2l & ~n0l & ~n1l;
    o2h |= n2h & ~n0h & ~n1h;
    vl |= n0l | n1l | n2l;
    vh |= n0h | n1h | n2h;
    r0l |= n0l;
    r0h |= n0h;
    r1l |= n1l;
    r1h |= n1h;
    r2l |= n2l;
    r2h |= n2h;
    f0l = n0l;
    f0h = n0h;
    f1l = n1l;
    f1h = n1h;
    f2l = n2l;
    f2h = n2h;
  }
  OWN[0] = o0l;
  OWN[1] = o0h;
  OWN[2] = o1l;
  OWN[3] = o1h;
  OWN[4] = o2l;
  OWN[5] = o2h;
  RCH[0] = r0l;
  RCH[1] = r0h;
  RCH[2] = r1l;
  RCH[3] = r1h;
  RCH[4] = r2l;
  RCH[5] = r2h;
  for (let s = 0; s < p.seats; s += 1) {
    const ol = OWN[s * 2] as number;
    const oh = OWN[s * 2 + 1] as number;
    CNT[s] = popcount(ol) + popcount(oh);
    // open edges from an own cell to a cell that is not own
    const eastL = ol >>> 1;
    const eastH = oh >>> 1;
    const westL = (ol << 1) & LO;
    const westH = (oh << 1) & HI;
    const southL = (ol >>> 7) | ((oh & 0x7f) << 21);
    const southH = oh >>> 7;
    const northL = (ol << 7) & LO;
    const northH = ((oh << 7) | (ol >>> 21)) & HI;
    GAPS[s] =
      popcount(ol & EL & ~eastL) +
      popcount(oh & EH & ~eastH) +
      popcount(ol & WL & ~westL) +
      popcount(oh & WH & ~westH) +
      popcount(ol & SL & ~southL) +
      popcount(oh & SH & ~southH) +
      popcount(ol & NL & ~northL) +
      popcount(oh & NH & ~northH);
  }
}

// Regions for the final count.
const REG = new Int8Array(TOTAL);
const RSIZE = new Int8Array(TOTAL);
const RMASK = new Uint8Array(TOTAL);
const queue = new Int8Array(TOTAL);

/** Final points and largest area per seat, set by `advance` when the board ends. */
export const POINTS = new Int32Array(3);
export const BIGGEST = new Int32Array(3);

function settle(p: Pos): void {
  const walls = p.walls;
  REG.fill(-1);
  let count = 0;
  for (let first = 0; first < TOTAL; first += 1) {
    if ((REG[first] as number) >= 0) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = first;
    REG[first] = count;
    while (head < tail) {
      const c = queue[head++] as number;
      const b = c * 4;
      for (let d = 0; d < 4; d += 1) {
        const to = NEIGHBOR[b + d] as number;
        if (to < 0 || (REG[to] as number) >= 0 || walls[EDGE[b + d] as number] === 1) continue;
        REG[to] = count;
        queue[tail++] = to;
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
    const s = m === 1 ? 0 : m === 2 ? 1 : 2;
    const size = RSIZE[r] as number;
    POINTS[s] = (POINTS[s] as number) + size;
    if (size > (BIGGEST[s] as number)) BIGGEST[s] = size;
  }
}

// One step from a cell set over open edges (the set itself not included).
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
    if ((EDGE[c * 4 + d] as number) >= 0) setSide(ANY, d === 0 ? 0 : d === 2 ? 2 : d === 1 ? 4 : 6, c, true);
  }
}
/** Cells from which a pawn could step to an empty neighbour: lo/hi over open sides, then lo/hi over any side. */
const MOB = new Int32Array(4);
function mobility(p: Pos, needAny: boolean): void {
  const el = ~((PAWN[0] as number) | (PAWN[2] as number) | (PAWN[4] as number)) & LO;
  const eh = ~((PAWN[1] as number) | (PAWN[3] as number) | (PAWN[5] as number)) & HI;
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
    ((o[0] as number) & eastL) | ((o[2] as number) & westL) | ((o[4] as number) & southL) | ((o[6] as number) & northL);
  MOB[1] =
    ((o[1] as number) & eastH) | ((o[3] as number) & westH) | ((o[5] as number) & southH) | ((o[7] as number) & northH);
  if (needAny) {
    o = ANY;
    MOB[2] =
      ((o[0] as number) & eastL) | ((o[2] as number) & westL) | ((o[4] as number) & southL) | ((o[6] as number) & northL);
    MOB[3] =
      ((o[1] as number) & eastH) | ((o[3] as number) & westH) | ((o[5] as number) & southH) | ((o[7] as number) & northH);
  }
}
/** Whether the seat has a move (needs a fresh `scan` and `mobility`). */
function seatMobile(p: Pos, s: number): boolean {
  const k = p.brk[s] === 1 ? 2 : 0;
  return (((PAWN[s * 2] as number) & (MOB[k] as number)) | ((PAWN[s * 2 + 1] as number) & (MOB[k + 1] as number))) !== 0;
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
  if (p.seats === 3) {
    const r2l = RCH[4] as number;
    const r2h = RCH[5] as number;
    cl |= (r0l & r2l) | (r1l & r2l) | (xl & r2l);
    ch |= (r0h & r2h) | (r1h & r2h) | (xh & r2h);
    step(o, r1l, r1h);
    cl |= xl & r2l;
    ch |= xh & r2h;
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
 * After `mover` played: scans the board (OWN/RCH/CNT/GAPS), then returns -1 when the board is over (POINTS/BIGGEST
 * hold the result), else the next seat to move. Also sets p.turn.
 */
export function advance(p: Pos, mover: number): number {
  scan(p);
  mobility(p, p.brk[0] === 1 || p.brk[1] === 1 || p.brk[2] === 1);
  if (contested(p)) {
    for (let step = 1; step <= p.seats; step += 1) {
      const s = (mover + step) % p.seats;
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

/** The finished board's value per seat: 1 for the winner; a duel tie in cells and largest area is 0.5 each. */
export function resultValues(p: Pos, out: Float64Array): void {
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
