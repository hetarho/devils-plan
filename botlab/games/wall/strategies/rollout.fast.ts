// Fast, allocation-free Wall Go rules for playouts: the same rules as core.ts (checked by rollout.scratch/check.ts),
// and the expert's one-turn reading (checked against expert.ts by rollout.scratch/check2.ts).
// Cell sets are two-word bitboards: cells 0..27 in the low word, 28..48 in the high word. Open-edge masks per direction
// turn flood fills and Voronoi readings into a few dozen integer operations a step. Turns are packed into one integer.
import { EDGE, EDGE_A, EDGE_B, NEIGHBOR, TOTAL, EDGES, SQUARE, MOVE, DONE, type Board, type Turn } from '../core.ts';

export const MAXP = 8;
export const MAXT = 512;
const LOM = (1 << 28) - 1;
const HIM = (1 << 21) - 1;

// Local tables (imported bindings are slower to read in hot loops).
const NB = Int32Array.from(NEIGHBOR);
const ED = Int32Array.from(EDGE);
const EA = Int32Array.from(EDGE_A);
const EB = Int32Array.from(EDGE_B);
/** Per edge: the two (mask index, bit) pairs a wall there closes. */
const EI1 = new Int32Array(EDGES);
const EB1 = new Int32Array(EDGES);
const EI2 = new Int32Array(EDGES);
const EB2 = new Int32Array(EDGES);
/** Per cell: word (0 lo, 1 hi) and bit. */
const CW = new Int32Array(TOTAL);
const CB = new Int32Array(TOTAL);
for (let c = 0; c < TOTAL; c += 1) {
  CW[c] = c < 28 ? 0 : 1;
  CB[c] = c < 28 ? 1 << c : 1 << (c - 28);
}
for (let e = 0; e < EDGES; e += 1) {
  const a = EA[e] as number;
  if (a < 0) continue;
  const b = EB[e] as number;
  const east = b - a === 1;
  // east/west: masks 0/1 (E) and 4/5 (W); south/north: 2/3 (S) and 6/7 (N)
  EI1[e] = (east ? 0 : 2) + (CW[a] as number);
  EB1[e] = CB[a] as number;
  EI2[e] = (east ? 4 : 6) + (CW[b] as number);
  EB2[e] = CB[b] as number;
}

export interface Pos {
  walls: Uint8Array; // 98 edges
  /** Open-direction masks: E lo/hi, S lo/hi, W lo/hi, N lo/hi (bit set: the cell may step that way). */
  m: Int32Array;
  occ: Int8Array; // 49 cells: pawn index or -1
  pc: Int8Array; // pawn cells
  po: Int8Array; // pawn owners
  pk: Int8Array; // pawn kinds
  np: number;
  seats: number;
  brk: Uint8Array; // seat still holds a break
  lead: Int8Array;
  turn: number;
  phase: number; // MOVE or DONE
  built: number;
  /** After DONE: points, biggest and order (best first). */
  points: Int8Array;
  biggest: Int8Array;
  order: Int8Array;
}

export function newPos(): Pos {
  return {
    walls: new Uint8Array(EDGES),
    m: new Int32Array(8),
    occ: new Int8Array(TOTAL).fill(-1),
    pc: new Int8Array(MAXP),
    po: new Int8Array(MAXP),
    pk: new Int8Array(MAXP),
    np: 0,
    seats: 2,
    brk: new Uint8Array(3),
    lead: new Int8Array(3),
    turn: 0,
    phase: MOVE,
    built: 0,
    points: new Int8Array(3),
    biggest: new Int8Array(3),
    order: new Int8Array(3),
  };
}

function buildMasks(pos: Pos): void {
  const m = pos.m;
  m.fill(0);
  for (let c = 0; c < TOTAL; c += 1) {
    for (let d = 0; d < 4; d += 1) {
      const e = ED[c * 4 + d] as number;
      if (e >= 0 && pos.walls[e] !== 1) {
        const i = d * 2 + (CW[c] as number);
        m[i] = (m[i] as number) | (CB[c] as number);
      }
    }
  }
}

/** Builds a wall, keeping the open-direction masks in step. */
function wallOn(pos: Pos, e: number): void {
  pos.walls[e] = 1;
  const m = pos.m;
  const i1 = EI1[e] as number;
  const i2 = EI2[e] as number;
  m[i1] = (m[i1] as number) & ~(EB1[e] as number);
  m[i2] = (m[i2] as number) & ~(EB2[e] as number);
}
function wallOff(pos: Pos, e: number): void {
  pos.walls[e] = 0;
  const m = pos.m;
  const i1 = EI1[e] as number;
  const i2 = EI2[e] as number;
  m[i1] = (m[i1] as number) | (EB1[e] as number);
  m[i2] = (m[i2] as number) | (EB2[e] as number);
}

export function fromBoard(board: Board, out: Pos = newPos()): Pos {
  out.walls.set(board.walls);
  buildMasks(out);
  out.occ.fill(-1);
  out.np = board.cell.length;
  for (let p = 0; p < out.np; p += 1) {
    out.pc[p] = board.cell[p] as number;
    out.po[p] = board.owner[p] as number;
    out.pk[p] = board.kind[p] as number;
    out.occ[board.cell[p] as number] = p;
  }
  out.seats = board.seats;
  for (let s = 0; s < 3; s += 1) {
    out.brk[s] = board.breaker[s] ? 1 : 0;
    out.lead[s] = (board.lead[s] ?? s) as number;
  }
  out.turn = board.turn;
  out.phase = board.phase === DONE ? DONE : MOVE;
  out.built = board.built;
  return out;
}

export function copyPos(dst: Pos, src: Pos): void {
  dst.walls.set(src.walls);
  dst.occ.set(src.occ);
  const dm = dst.m;
  const sm = src.m;
  for (let i = 0; i < 8; i += 1) dm[i] = sm[i] as number;
  const np = src.np;
  for (let p = 0; p < np; p += 1) {
    dst.pc[p] = src.pc[p] as number;
    dst.po[p] = src.po[p] as number;
    dst.pk[p] = src.pk[p] as number;
  }
  for (let s = 0; s < 3; s += 1) {
    dst.brk[s] = src.brk[s] as number;
    dst.lead[s] = src.lead[s] as number;
  }
  dst.np = np;
  dst.seats = src.seats;
  dst.turn = src.turn;
  dst.phase = src.phase;
  dst.built = src.built;
}

// Packed turn: from | to << 6 | (brk + 1) << 12 | wall << 19.
export const tFrom = (t: number): number => t & 63;
export const tTo = (t: number): number => (t >> 6) & 63;
export const tBrk = (t: number): number => ((t >> 12) & 127) - 1;
export const tWall = (t: number): number => (t >> 19) & 127;
export const pack = (from: number, to: number, brk: number, wall: number): number =>
  from | (to << 6) | ((brk + 1) << 12) | (wall << 19);
export const toTurn = (t: number): Turn => ({ from: tFrom(t), to: tTo(t), brk: tBrk(t), wall: tWall(t) });
export const turnOf = (turn: Turn): number =>
  pack(turn.from as number, turn.to as number, turn.brk ?? -1, turn.wall as number);

const seen = new Int32Array(TOTAL);
const counter = new Int32Array(1);

function addWalls(walls: Uint8Array, head: number, to: number, brk: number, out: Int32Array, n: number): number {
  const base = to * 4;
  for (let d = 0; d < 4; d += 1) {
    const e = ED[base + d] as number;
    if (e < 0 || (walls[e] === 1 && e !== brk)) continue;
    out[n++] = head | (e << 19);
  }
  return n;
}

/** Every turn of `seat` (moves with each wall), packed, into `out`; returns the count. */
export function genTurns(pos: Pos, seat: number, out: Int32Array): number {
  const w = pos.walls;
  const occ = pos.occ;
  const breaker = pos.brk[seat] === 1;
  let n = 0;
  for (let p = 0; p < pos.np; p += 1) {
    if (pos.po[p] !== seat) continue;
    const from = pos.pc[p] as number;
    const square = pos.pk[p] === SQUARE;
    const id = (counter[0] = (counter[0] as number) + 1);
    for (let d = 0; d < 4; d += 1) {
      const mid = NB[from * 4 + d] as number;
      if (mid < 0 || occ[mid] !== -1) continue;
      const e1 = ED[from * 4 + d] as number;
      const w1 = w[e1] === 1;
      if (!w1) {
        if (seen[mid] !== id) {
          seen[mid] = id;
          n = addWalls(w, from | (mid << 6), mid, -1, out, n);
        }
      } else if (breaker) n = addWalls(w, from | (mid << 6) | ((e1 + 1) << 12), mid, e1, out, n);
      const reps = square ? 1 : 2;
      for (let k = 0; k < reps; k += 1) {
        const d2 = square ? d : k === 0 ? (d + 1) & 3 : (d + 3) & 3;
        const to = NB[mid * 4 + d2] as number;
        if (to < 0 || occ[to] !== -1) continue;
        const e2 = ED[mid * 4 + d2] as number;
        const w2 = w[e2] === 1;
        if (w1 && w2) continue;
        if (w1 || w2) {
          if (breaker) {
            const b = w1 ? e1 : e2;
            n = addWalls(w, from | (to << 6) | ((b + 1) << 12), to, b, out, n);
          }
        } else if (seen[to] !== id) {
          seen[to] = id;
          n = addWalls(w, from | (to << 6), to, -1, out, n);
        }
      }
    }
  }
  return n;
}

function pawnCanMove(pos: Pos, p: number): boolean {
  const from = pos.pc[p] as number;
  const breaker = pos.brk[pos.po[p] as number] === 1;
  const occ = pos.occ;
  const w = pos.walls;
  for (let d = 0; d < 4; d += 1) {
    const mid = NB[from * 4 + d] as number;
    if (mid < 0 || occ[mid] !== -1) continue;
    if (breaker || w[ED[from * 4 + d] as number] !== 1) return true;
  }
  return false;
}

export function seatCanMove(pos: Pos, seat: number): boolean {
  for (let p = 0; p < pos.np; p += 1) if (pos.po[p] === seat && pawnCanMove(pos, p)) return true;
  return false;
}

export const popcount = (v: number): number => {
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
};
/** popcount(a) + popcount(b) in one multiply. */
export const popcount2 = (a: number, b: number): number => {
  a -= (a >>> 1) & 0x55555555;
  a = (a & 0x33333333) + ((a >>> 2) & 0x33333333);
  a = (a + (a >>> 4)) & 0x0f0f0f0f;
  b -= (b >>> 1) & 0x55555555;
  b = (b & 0x33333333) + ((b >>> 2) & 0x33333333);
  b = (b + (b >>> 4)) & 0x0f0f0f0f;
  return Math.imul(a + b, 0x01010101) >>> 24;
};

const inSet = (lo: number, hi: number, c: number): boolean =>
  ((c < 28 ? lo : hi) & (CB[c] as number)) !== 0;

const fill = new Int32Array(2);
/** Flood fill over open edges from the set (lo, hi) into `fill`. */
function flood(m: Int32Array, lo: number, hi: number): void {
  const eL = m[0] as number;
  const eH = m[1] as number;
  const sL = m[2] as number;
  const sH = m[3] as number;
  const wL = m[4] as number;
  const wH = m[5] as number;
  const nL = m[6] as number;
  const nH = m[7] as number;
  for (;;) {
    const t1 = lo & sL;
    const t2 = hi & nH;
    const nl = lo | ((lo & eL) << 1) | ((lo & wL) >>> 1) | ((t1 << 7) & LOM) | ((lo & nL) >>> 7) | ((t2 & 127) << 21);
    const nh = hi | ((hi & eH) << 1) | ((hi & wH) >>> 1) | (((hi & sH) << 7) & HIM) | (t2 >>> 7) | (t1 >>> 21);
    if (nl === lo && nh === hi) break;
    lo = nl;
    hi = nh;
  }
  fill[0] = lo;
  fill[1] = hi;
}

// Voronoi results: counts, reaches (areas holding each seat's pawns) and strictly-first cells, lo/hi per seat.
export const VCOUNT = new Int32Array(3);
export const VREACH = new Int32Array(6);
export const VOWN = new Int32Array(6);
/** Cells in areas shared by two or more seats (after `voronoi`). */
export const SHARED = new Int32Array(2);

function voronoi2(pos: Pos): void {
  const m = pos.m;
  const eL = m[0] as number;
  const eH = m[1] as number;
  const sL = m[2] as number;
  const sH = m[3] as number;
  const wL = m[4] as number;
  const wH = m[5] as number;
  const nL = m[6] as number;
  const nH = m[7] as number;
  let aL = 0;
  let aH = 0;
  let bL = 0;
  let bH = 0;
  const pc = pos.pc;
  const po = pos.po;
  for (let p = 0; p < pos.np; p += 1) {
    const c = pc[p] as number;
    const bit = CB[c] as number;
    if (po[p] === 0) {
      if (c < 28) aL |= bit;
      else aH |= bit;
    } else if (c < 28) bL |= bit;
    else bH |= bit;
  }
  let oaL = aL;
  let oaH = aH;
  let obL = bL;
  let obH = bH;
  for (;;) {
    let t1 = aL & sL;
    let t2 = aH & nH;
    const naL = aL | ((aL & eL) << 1) | ((aL & wL) >>> 1) | ((t1 << 7) & LOM) | ((aL & nL) >>> 7) | ((t2 & 127) << 21);
    const naH = aH | ((aH & eH) << 1) | ((aH & wH) >>> 1) | (((aH & sH) << 7) & HIM) | (t2 >>> 7) | (t1 >>> 21);
    t1 = bL & sL;
    t2 = bH & nH;
    const nbL = bL | ((bL & eL) << 1) | ((bL & wL) >>> 1) | ((t1 << 7) & LOM) | ((bL & nL) >>> 7) | ((t2 & 127) << 21);
    const nbH = bH | ((bH & eH) << 1) | ((bH & wH) >>> 1) | (((bH & sH) << 7) & HIM) | (t2 >>> 7) | (t1 >>> 21);
    if (naL === aL && naH === aH && nbL === bL && nbH === bH) break;
    oaL |= naL & ~nbL;
    oaH |= naH & ~nbH;
    obL |= nbL & ~naL;
    obH |= nbH & ~naH;
    aL = naL;
    aH = naH;
    bL = nbL;
    bH = nbH;
  }
  // a cell reached by B no later than A is not A's: oa only gains cells A reached first, but a cell first reached by
  // A and later by B stays A's, which is right; ties were excluded at the step they happened.
  VCOUNT[0] = popcount2(oaL, oaH);
  VCOUNT[1] = popcount2(obL, obH);
  VCOUNT[2] = 0;
  VREACH[0] = aL;
  VREACH[1] = aH;
  VREACH[2] = bL;
  VREACH[3] = bH;
  VREACH[4] = 0;
  VREACH[5] = 0;
  VOWN[0] = oaL;
  VOWN[1] = oaH;
  VOWN[2] = obL;
  VOWN[3] = obH;
  VOWN[4] = 0;
  VOWN[5] = 0;
  SHARED[0] = aL & bL;
  SHARED[1] = aH & bH;
}

function voronoi3(pos: Pos): void {
  const m = pos.m;
  const eL = m[0] as number;
  const eH = m[1] as number;
  const sL = m[2] as number;
  const sH = m[3] as number;
  const wL = m[4] as number;
  const wH = m[5] as number;
  const nL = m[6] as number;
  const nH = m[7] as number;
  let aL = 0;
  let aH = 0;
  let bL = 0;
  let bH = 0;
  let cL = 0;
  let cH = 0;
  for (let p = 0; p < pos.np; p += 1) {
    const c = pos.pc[p] as number;
    const s = pos.po[p] as number;
    const lo = c < 28 ? (CB[c] as number) : 0;
    const hi = c < 28 ? 0 : (CB[c] as number);
    if (s === 0) {
      aL |= lo;
      aH |= hi;
    } else if (s === 1) {
      bL |= lo;
      bH |= hi;
    } else {
      cL |= lo;
      cH |= hi;
    }
  }
  let oaL = aL;
  let oaH = aH;
  let obL = bL;
  let obH = bH;
  let ocL = cL;
  let ocH = cH;
  for (;;) {
    let t1 = aL & sL;
    let t2 = aH & nH;
    const naL = aL | ((aL & eL) << 1) | ((aL & wL) >>> 1) | ((t1 << 7) & LOM) | ((aL & nL) >>> 7) | ((t2 & 127) << 21);
    const naH = aH | ((aH & eH) << 1) | ((aH & wH) >>> 1) | (((aH & sH) << 7) & HIM) | (t2 >>> 7) | (t1 >>> 21);
    t1 = bL & sL;
    t2 = bH & nH;
    const nbL = bL | ((bL & eL) << 1) | ((bL & wL) >>> 1) | ((t1 << 7) & LOM) | ((bL & nL) >>> 7) | ((t2 & 127) << 21);
    const nbH = bH | ((bH & eH) << 1) | ((bH & wH) >>> 1) | (((bH & sH) << 7) & HIM) | (t2 >>> 7) | (t1 >>> 21);
    t1 = cL & sL;
    t2 = cH & nH;
    const ncL = cL | ((cL & eL) << 1) | ((cL & wL) >>> 1) | ((t1 << 7) & LOM) | ((cL & nL) >>> 7) | ((t2 & 127) << 21);
    const ncH = cH | ((cH & eH) << 1) | ((cH & wH) >>> 1) | (((cH & sH) << 7) & HIM) | (t2 >>> 7) | (t1 >>> 21);
    if (naL === aL && naH === aH && nbL === bL && nbH === bH && ncL === cL && ncH === cH) break;
    oaL |= naL & ~aL & ~nbL & ~ncL;
    oaH |= naH & ~aH & ~nbH & ~ncH;
    obL |= nbL & ~bL & ~naL & ~ncL;
    obH |= nbH & ~bH & ~naH & ~ncH;
    ocL |= ncL & ~cL & ~naL & ~nbL;
    ocH |= ncH & ~cH & ~naH & ~nbH;
    aL = naL;
    aH = naH;
    bL = nbL;
    bH = nbH;
    cL = ncL;
    cH = ncH;
  }
  VCOUNT[0] = popcount2(oaL, oaH);
  VCOUNT[1] = popcount2(obL, obH);
  VCOUNT[2] = popcount2(ocL, ocH);
  VREACH[0] = aL;
  VREACH[1] = aH;
  VREACH[2] = bL;
  VREACH[3] = bH;
  VREACH[4] = cL;
  VREACH[5] = cH;
  VOWN[0] = oaL;
  VOWN[1] = oaH;
  VOWN[2] = obL;
  VOWN[3] = obH;
  VOWN[4] = ocL;
  VOWN[5] = ocH;
  SHARED[0] = (aL & bL) | (aL & cL) | (bL & cL);
  SHARED[1] = (aH & bH) | (aH & cH) | (bH & cH);
}

/** Who reaches each cell strictly first by walking distance (pawns ignored), each seat's reach and the shared areas. */
export function voronoi(pos: Pos): void {
  if (pos.seats === 2) voronoi2(pos);
  else voronoi3(pos);
}

/** Open edges between the seat's Voronoi cells and anything else (after `voronoi`). */
export function gapsOf(pos: Pos, seat: number): number {
  const m = pos.m;
  const ol = VOWN[seat * 2] as number;
  const oh = VOWN[seat * 2 + 1] as number;
  const sl = (ol >>> 7) | ((oh & 127) << 21);
  const sh = oh >>> 7;
  return (
    popcount2((ol ^ (ol >>> 1)) & (m[0] as number), (oh ^ (oh >>> 1)) & (m[1] as number)) +
    popcount2((ol ^ sl) & (m[2] as number), (oh ^ sh) & (m[3] as number))
  );
}

/** The Voronoi owner of a cell after `voronoi`: a seat, or -1. */
export function vOwner(c: number): number {
  const word = CW[c] as number;
  const bit = CB[c] as number;
  if (((VOWN[word] as number) & bit) !== 0) return 0;
  if (((VOWN[2 + word] as number) & bit) !== 0) return 1;
  if (((VOWN[4 + word] as number) & bit) !== 0) return 2;
  return -1;
}

/** After `voronoi`: whether rivals share an area in which one of their pawns can still move. */
export function liveAfterVoronoi(pos: Pos): boolean {
  const sl = SHARED[0] as number;
  const sh = SHARED[1] as number;
  if (sl === 0 && sh === 0) return false;
  for (let p = 0; p < pos.np; p += 1) {
    if (inSet(sl, sh, pos.pc[p] as number) && pawnCanMove(pos, p)) return true;
  }
  return false;
}

/** After `voronoi`: the cells in areas holding only the seat's pawns. */
export function sealedOf(seat: number): number {
  return popcount2(
    (VREACH[seat * 2] as number) & ~(SHARED[0] as number),
    (VREACH[seat * 2 + 1] as number) & ~(SHARED[1] as number),
  );
}

/** Largest single area per seat among its own sealed areas (after `voronoi`). */
export const BIGGEST = new Int32Array(3);
export function biggestAfterVoronoi(pos: Pos): void {
  for (let s = 0; s < pos.seats; s += 1) {
    let big = 0;
    for (let p = 0; p < pos.np; p += 1) {
      if (pos.po[p] !== s) continue;
      const c = pos.pc[p] as number;
      flood(pos.m, c < 28 ? (CB[c] as number) : 0, c < 28 ? 0 : (CB[c] as number));
      const fl = fill[0] as number;
      const fh = fill[1] as number;
      let mixed = false;
      for (let q = 0; q < pos.np; q += 1) {
        if (pos.po[q] !== s && inSet(fl, fh, pos.pc[q] as number)) mixed = true;
      }
      if (mixed) continue;
      const size = popcount2(fl, fh);
      if (size > big) big = size;
    }
    BIGGEST[s] = big;
  }
}

function settle(pos: Pos): void {
  const n = pos.seats;
  biggestAfterVoronoi(pos);
  for (let s = 0; s < n; s += 1) {
    pos.points[s] = sealedOf(s);
    pos.biggest[s] = BIGGEST[s] as number;
    pos.order[s] = s;
  }
  for (let i = 1; i < n; i += 1) {
    const x = pos.order[i] as number;
    let j = i - 1;
    while (j >= 0) {
      const y = pos.order[j] as number;
      const better =
        (pos.points[x] as number) - (pos.points[y] as number) ||
        (pos.biggest[x] as number) - (pos.biggest[y] as number) ||
        (pos.lead[y] as number) - (pos.lead[x] as number);
      if (better <= 0) break;
      pos.order[j + 1] = y;
      j -= 1;
    }
    pos.order[j + 1] = x;
  }
  pos.phase = DONE;
}

// After `apply`, the Voronoi arrays describe the new position (unless it is DONE, when they still do).
function proceed(pos: Pos, from: number): void {
  voronoi(pos);
  if (!liveAfterVoronoi(pos)) {
    settle(pos);
    return;
  }
  for (let step = 0; step < pos.seats; step += 1) {
    const seat = (from + step) % pos.seats;
    if (seatCanMove(pos, seat)) {
      pos.turn = seat;
      return;
    }
  }
  settle(pos);
}

/** Plays a packed turn of the seat in turn, in place. The Voronoi arrays describe the result afterwards. */
export function apply(pos: Pos, t: number): void {
  const seat = pos.turn;
  const from = t & 63;
  const to = (t >> 6) & 63;
  const brk = ((t >> 12) & 127) - 1;
  if (brk >= 0) {
    wallOff(pos, brk);
    pos.brk[seat] = 0;
  }
  const p = pos.occ[from] as number;
  pos.occ[from] = -1;
  pos.occ[to] = p;
  pos.pc[p] = to;
  wallOn(pos, (t >> 19) & 127);
  pos.built += 1;
  proceed(pos, (seat + 1) % pos.seats);
}

// Light apply/undo (no turn bookkeeping, break flags kept as the readings do).
export function doMove(pos: Pos, t: number): void {
  const from = t & 63;
  const to = (t >> 6) & 63;
  const brk = ((t >> 12) & 127) - 1;
  if (brk >= 0) wallOff(pos, brk);
  const p = pos.occ[from] as number;
  pos.occ[from] = -1;
  pos.occ[to] = p;
  pos.pc[p] = to;
  wallOn(pos, (t >> 19) & 127);
}
export function undoMove(pos: Pos, t: number): void {
  const from = t & 63;
  const to = (t >> 6) & 63;
  const brk = ((t >> 12) & 127) - 1;
  wallOff(pos, (t >> 19) & 127);
  if (brk >= 0) wallOn(pos, brk);
  const p = pos.occ[to] as number;
  pos.occ[to] = -1;
  pos.occ[from] = p;
  pos.pc[p] = from;
}

export interface Weights {
  breakCost: number;
  breakOpen: number;
  clutter: number;
  openBorder: number;
  decided: number;
  closing: number;
  cutCost: number;
}
export const EXPERT_W: Weights = {
  breakCost: 2.5,
  breakOpen: 12,
  clutter: 0.8,
  openBorder: 0.6,
  decided: 60,
  closing: 0.5,
  cutCost: 100,
};

/** The closed-board value for `seat` after `voronoi` (expert: margin plus the decided bonus). */
function closedValue(pos: Pos, seat: number, w: Weights, reply: boolean): number {
  biggestAfterVoronoi(pos);
  let best = -1e9;
  for (let s = 0; s < pos.seats; s += 1) {
    if (s === seat) continue;
    const v = sealedOf(s) + (BIGGEST[s] as number) / 100;
    if (v > best) best = v;
  }
  const margin = sealedOf(seat) + (BIGGEST[seat] as number) / 100 - best;
  return margin + (margin > 0 ? w.decided : margin === 0 ? w.decided / 2 : reply ? -w.decided : w.closing);
}

/** The seat's standing in the position (expert outlook without the wall term). */
export function standing(pos: Pos, seat: number, w: Weights, reply: boolean): number {
  voronoi(pos);
  if (!liveAfterVoronoi(pos)) return closedValue(pos, seat, w, reply);
  let best = -1;
  for (let s = 0; s < pos.seats; s += 1) if (s !== seat && (VCOUNT[s] as number) > best) best = VCOUNT[s] as number;
  return (VCOUNT[seat] as number) - best - gapsOf(pos, seat) * w.openBorder;
}

/** The expert's one-turn value of a packed turn for `seat` (`held`: its sealed cells now; `price`: a break's toll). */
export function turnValue(pos: Pos, t: number, seat: number, held: number, price: number, w: Weights): number {
  doMove(pos, t);
  voronoi(pos);
  let value: number;
  if (!liveAfterVoronoi(pos)) value = closedValue(pos, seat, w, false);
  else {
    let best = -1;
    for (let s = 0; s < pos.seats; s += 1) if (s !== seat && (VCOUNT[s] as number) > best) best = VCOUNT[s] as number;
    value = (VCOUNT[seat] as number) - best - gapsOf(pos, seat) * w.openBorder;
    const wall = (t >> 19) & 127;
    const a = vOwner(EA[wall] as number);
    if (a >= 0 && a === vOwner(EB[wall] as number)) value += a === seat ? -w.clutter : w.clutter / 2;
    if (held > 0) {
      const settled = sealedOf(seat);
      if (held > settled) value -= (held - settled) * w.cutCost;
    }
  }
  if (((t >> 12) & 127) !== 0) value -= price;
  undoMove(pos, t);
  return value;
}

/** The seat's sealed cells now, and the price of a break (open-board pricing), for `turnValue`. */
export const ROOT = { held: 0, price: 0 };
export function rootInfo(pos: Pos, seat: number, w: Weights): void {
  voronoi(pos);
  let sealed = 0;
  for (let s = 0; s < pos.seats; s += 1) sealed += sealedOf(s);
  ROOT.held = sealedOf(seat);
  ROOT.price = Math.max(w.breakCost, w.breakOpen * (1 - sealed / TOTAL));
}

// Setup phase helpers: a position whose pawns are still being placed.

/** Places a pawn (setup). */
export function addPawn(pos: Pos, cell: number, owner: number, kind: number): void {
  const p = pos.np;
  pos.pc[p] = cell;
  pos.po[p] = owner;
  pos.pk[p] = kind;
  pos.occ[cell] = p;
  pos.np = p + 1;
}

/** Ends the setup: the first seat that can move from `first` moves (or the board ends at once). */
export function startMoves(pos: Pos, first: number): void {
  pos.phase = MOVE;
  proceed(pos, first);
}

const CENTER = new Float64Array(TOTAL);
for (let c = 0; c < TOTAL; c += 1) CENTER[c] = (Math.abs((c % 7) - 3) + Math.abs(Math.floor(c / 7) - 3)) / 10;

/** The expert's placement value of every open cell for `seat` into `out` (NaN on occupied cells). */
export function placementValues(pos: Pos, seat: number, out: Float64Array): void {
  for (let c = 0; c < TOTAL; c += 1) {
    if (pos.occ[c] !== -1) {
      out[c] = NaN;
      continue;
    }
    addPawn(pos, c, seat, SQUARE);
    voronoi(pos);
    pos.np -= 1;
    pos.occ[c] = -1;
    let rival = 0;
    for (let s = 0; s < pos.seats; s += 1) if (s !== seat && (VCOUNT[s] as number) > rival) rival = VCOUNT[s] as number;
    out[c] = (VCOUNT[seat] as number) - rival - (CENTER[c] as number);
  }
}
