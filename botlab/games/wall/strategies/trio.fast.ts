// Fast exact replica of the expert's reading (expert.ts) on a mutable position with in-place apply/undo.
// Same values, same order, same ties as `prospects`, `outlook` and `search` (three seats: max^n; two seats: alpha-beta),
// so it predicts an expert rival's move exactly, several times faster. trio.scratch/fastcheck.ts proves the parity.
import { EDGE, EDGE_A, EDGE_B, NEIGHBOR, TOTAL, type Board, type Turn } from '../core.ts';
import { EXPERT, EXPERT_PLIES, type Weights } from '../expert.ts';

export interface Pos {
  walls: Uint8Array;
  cell: Int8Array;
  owner: Int8Array;
  kind: Int8Array;
  occ: Uint8Array;
  /** pawn index standing on each cell, or -1 */
  at: Int8Array;
  pawns: number;
  seats: number;
  breaker: Uint8Array;
  /** open-edge bitboards: [east lo, east hi, south lo, south hi]; 8 bits a row, rows 0-3 in lo, 4-6 in hi */
  m: Int32Array;
}

// ---- bitboards ----
/** For each edge: index into Pos.m and the bit. */
const EDGE_SLOT = new Int8Array(98);
const EDGE_BIT = new Int32Array(98);
export const CELL_WORD = new Int8Array(TOTAL);
export const CELL_BIT = new Int32Array(TOTAL);
for (let cell = 0; cell < TOTAL; cell += 1) {
  const y = Math.floor(cell / 7);
  const x = cell % 7;
  CELL_WORD[cell] = y < 4 ? 0 : 1;
  CELL_BIT[cell] = 1 << ((y < 4 ? y : y - 4) * 8 + x);
}
for (let edge = 0; edge < 98; edge += 1) {
  const cell = edge < TOTAL ? edge : edge - TOTAL;
  EDGE_SLOT[edge] = (edge < TOTAL ? 0 : 2) + (CELL_WORD[cell] as number);
  EDGE_BIT[edge] = CELL_BIT[cell] as number;
}
function masksOf(walls: Uint8Array): Int32Array {
  const m = new Int32Array(4);
  for (let edge = 0; edge < 98; edge += 1) {
    if ((EDGE_A[edge] as number) < 0) continue;
    if (walls[edge] !== 1) m[EDGE_SLOT[edge] as number] = (m[EDGE_SLOT[edge] as number] as number) | (EDGE_BIT[edge] as number);
  }
  return m;
}

export function toPos(board: Board): Pos {
  const pawns = board.cell.length;
  const at = new Int8Array(TOTAL).fill(-1);
  for (let pawn = 0; pawn < pawns; pawn += 1) at[board.cell[pawn] as number] = pawn;
  return {
    walls: board.walls.slice(),
    cell: Int8Array.from(board.cell),
    owner: Int8Array.from(board.owner),
    kind: Int8Array.from(board.kind),
    occ: board.occupied.slice(),
    at,
    pawns,
    seats: board.seats,
    breaker: Uint8Array.from(board.breaker.map((b) => (b ? 1 : 0))),
    m: masksOf(board.walls),
  };
}

export function copyPos(p: Pos): Pos {
  return {
    walls: p.walls.slice(),
    cell: p.cell.slice(),
    owner: p.owner,
    kind: p.kind,
    occ: p.occ.slice(),
    at: p.at.slice(),
    pawns: p.pawns,
    seats: p.seats,
    breaker: p.breaker.slice(),
    m: p.m.slice(),
  };
}

/** Moves the pawn and builds the wall (break first). Does not touch break flags (readings keep the root's flags). */
export function apply(p: Pos, from: number, to: number, brk: number, wall: number): void {
  if (brk >= 0) {
    p.walls[brk] = 0;
    p.m[EDGE_SLOT[brk] as number] = (p.m[EDGE_SLOT[brk] as number] as number) | (EDGE_BIT[brk] as number);
  }
  const pawn = p.at[from] as number;
  p.at[from] = -1;
  p.at[to] = pawn;
  p.cell[pawn] = to;
  p.occ[from] = 0;
  p.occ[to] = 1;
  p.walls[wall] = 1;
  p.m[EDGE_SLOT[wall] as number] = (p.m[EDGE_SLOT[wall] as number] as number) & ~(EDGE_BIT[wall] as number);
}
export function undo(p: Pos, from: number, to: number, brk: number, wall: number): void {
  p.walls[wall] = 0;
  p.m[EDGE_SLOT[wall] as number] = (p.m[EDGE_SLOT[wall] as number] as number) | (EDGE_BIT[wall] as number);
  const pawn = p.at[to] as number;
  p.at[to] = -1;
  p.at[from] = pawn;
  p.cell[pawn] = from;
  p.occ[to] = 0;
  p.occ[from] = 1;
  if (brk >= 0) {
    p.walls[brk] = 1;
    p.m[EDGE_SLOT[brk] as number] = (p.m[EDGE_SLOT[brk] as number] as number) & ~(EDGE_BIT[brk] as number);
  }
}

// ---- turn generation (engine order) ----
/** Turns are packed four to a slot: from, to, brk, wall. */
const seenKeys = new Int32Array(256);
export function genTurns(p: Pos, seat: number, out: Int16Array, breaker = p.breaker[seat] === 1): number {
  const { walls, occ } = p;
  let n = 0;
  let seen = 0;
  const add = (from: number, to: number, a: number, b: number): void => {
    const wa = walls[a] === 1;
    const wb = b >= 0 && walls[b] === 1;
    if (wa && wb) return;
    const brk = wa ? a : wb ? b : -1;
    if (brk >= 0 && !breaker) return;
    const key = (from * TOTAL + to) * 99 + (brk + 1);
    for (let i = 0; i < seen; i += 1) if (seenKeys[i] === key) return;
    seenKeys[seen++] = key;
    for (let d = 0; d < 4; d += 1) {
      const edge = EDGE[to * 4 + d] as number;
      if (edge >= 0 && (walls[edge] !== 1 || edge === brk)) {
        out[n++] = from;
        out[n++] = to;
        out[n++] = brk;
        out[n++] = edge;
      }
    }
  };
  for (let pawn = 0; pawn < p.pawns; pawn += 1) {
    if (p.owner[pawn] !== seat) continue;
    const from = p.cell[pawn] as number;
    const square = p.kind[pawn] === 0;
    for (let d = 0; d < 4; d += 1) {
      const middle = NEIGHBOR[from * 4 + d] as number;
      if (middle < 0 || occ[middle] === 1) continue;
      const first = EDGE[from * 4 + d] as number;
      add(from, middle, first, -1);
      const d1 = square ? d : (d + 1) % 4;
      const to1 = NEIGHBOR[middle * 4 + d1] as number;
      if (to1 >= 0 && occ[to1] !== 1) add(from, to1, first, EDGE[middle * 4 + d1] as number);
      if (!square) {
        const d2 = (d + 3) % 4;
        const to2 = NEIGHBOR[middle * 4 + d2] as number;
        if (to2 >= 0 && occ[to2] !== 1) add(from, to2, first, EDGE[middle * 4 + d2] as number);
      }
    }
  }
  return n >> 2;
}

/** Whether a pawn can move at all (one step into a free cell, across a wall only with the break). */
function pawnCanMove(p: Pos, pawn: number): boolean {
  const from = p.cell[pawn] as number;
  const brk = p.breaker[p.owner[pawn] as number] === 1;
  for (let d = 0; d < 4; d += 1) {
    const middle = NEIGHBOR[from * 4 + d] as number;
    if (middle < 0 || p.occ[middle] === 1) continue;
    if (brk || p.walls[EDGE[from * 4 + d] as number] !== 1) return true;
  }
  return false;
}
export function seatCanMove(p: Pos, seat: number): boolean {
  for (let pawn = 0; pawn < p.pawns; pawn += 1) if (p.owner[pawn] === seat && pawnCanMove(p, pawn)) return true;
  return false;
}

// ---- territory ----
export const REG = new Int8Array(TOTAL);
const queue = new Int8Array(TOTAL);
export const SIZES = new Int8Array(TOTAL);
export const OWNERS = new Int8Array(TOTAL);
export const POINTS = new Int32Array(4);
export const BIGGEST = new Int32Array(4);
export let REGIONS = 0;

/** Fills REG, SIZES, OWNERS, POINTS, BIGGEST; returns whether the board is still contested. */
export function terr(p: Pos): boolean {
  const { walls } = p;
  REG.fill(-1);
  let count = 0;
  for (let first = 0; first < TOTAL; first += 1) {
    if ((REG[first] as number) >= 0) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = first;
    REG[first] = count;
    while (head < tail) {
      const cell = queue[head++] as number;
      for (let d = 0; d < 4; d += 1) {
        const to = NEIGHBOR[cell * 4 + d] as number;
        if (to < 0 || (REG[to] as number) >= 0 || walls[EDGE[cell * 4 + d] as number] === 1) continue;
        REG[to] = count;
        queue[tail++] = to;
      }
    }
    SIZES[count] = tail;
    count += 1;
  }
  REGIONS = count;
  OWNERS.fill(-1, 0, count);
  for (let pawn = 0; pawn < p.pawns; pawn += 1) {
    const region = REG[p.cell[pawn] as number] as number;
    const seat = p.owner[pawn] as number;
    const had = OWNERS[region] as number;
    OWNERS[region] = had === -1 || had === seat ? seat : -2;
  }
  POINTS.fill(0);
  BIGGEST.fill(0);
  let shared = false;
  for (let region = 0; region < count; region += 1) {
    const seat = OWNERS[region] as number;
    if (seat === -2) shared = true;
    if (seat < 0) continue;
    const area = SIZES[region] as number;
    POINTS[seat] = (POINTS[seat] as number) + area;
    if (area > (BIGGEST[seat] as number)) BIGGEST[seat] = area;
  }
  if (!shared) return false;
  for (let seat = 0; seat < p.seats; seat += 1) {
    for (let pawn = 0; pawn < p.pawns; pawn += 1) {
      if (p.owner[pawn] !== seat) continue;
      if (OWNERS[REG[p.cell[pawn] as number] as number] === -2 && pawnCanMove(p, pawn)) return true;
    }
  }
  return false;
}

// ---- influence ----
export const DIST = [new Int8Array(TOTAL), new Int8Array(TOTAL), new Int8Array(TOTAL)];
export const INF = new Int8Array(TOTAL);
export const COUNTS = new Int32Array(4);

export function bfs(p: Pos, seat: number, out: Int8Array): void {
  const { walls } = p;
  out.fill(127);
  let head = 0;
  let tail = 0;
  for (let pawn = 0; pawn < p.pawns; pawn += 1) {
    if (p.owner[pawn] !== seat) continue;
    const cell = p.cell[pawn] as number;
    if (out[cell] === 127) {
      out[cell] = 0;
      queue[tail++] = cell;
    }
  }
  while (head < tail) {
    const cell = queue[head++] as number;
    const next = (out[cell] as number) + 1;
    for (let d = 0; d < 4; d += 1) {
      const to = NEIGHBOR[cell * 4 + d] as number;
      if (to < 0 || out[to] !== 127 || walls[EDGE[cell * 4 + d] as number] === 1) continue;
      out[to] = next;
      queue[tail++] = to;
    }
  }
}

const MASK = new Uint8Array(TOTAL);
const MDIST = new Int8Array(TOTAL);
const OWNER_OF_MASK = new Int8Array([-1, 0, 1, -1, 2, -1, -1, -1, 3, -1, -1, -1, -1, -1, -1, -1]);
/** Who reaches each cell strictly first (one BFS carrying the set of nearest seats); fills INF and COUNTS. */
export function infl(p: Pos): void {
  const { walls } = p;
  MDIST.fill(127);
  MASK.fill(0);
  let head = 0;
  let tail = 0;
  for (let pawn = 0; pawn < p.pawns; pawn += 1) {
    const cell = p.cell[pawn] as number;
    MDIST[cell] = 0;
    MASK[cell] = 1 << (p.owner[pawn] as number);
    queue[tail++] = cell;
  }
  while (head < tail) {
    const cell = queue[head++] as number;
    const next = (MDIST[cell] as number) + 1;
    const mask = MASK[cell] as number;
    for (let d = 0; d < 4; d += 1) {
      const to = NEIGHBOR[cell * 4 + d] as number;
      if (to < 0 || walls[EDGE[cell * 4 + d] as number] === 1) continue;
      const dt = MDIST[to] as number;
      if (dt === 127) {
        MDIST[to] = next;
        MASK[to] = mask;
        queue[tail++] = to;
      } else if (dt === next) MASK[to] = (MASK[to] as number) | mask;
    }
  }
  COUNTS[0] = 0;
  COUNTS[1] = 0;
  COUNTS[2] = 0;
  COUNTS[3] = 0;
  for (let cell = 0; cell < TOTAL; cell += 1) {
    const who = OWNER_OF_MASK[MASK[cell] as number] as number;
    INF[cell] = who;
    if (who >= 0) COUNTS[who] = (COUNTS[who] as number) + 1;
  }
}

const LABEL = new Int8Array(TOTAL);
const UF = new Int8Array(8);
const LCOUNT = new Int32Array(8);
const ROWN = new Int8Array(8);
const RSIZE = new Int32Array(8);
const find = (x: number): number => {
  while (UF[x] !== x) {
    UF[x] = UF[UF[x] as number] as number;
    x = UF[x] as number;
  }
  return x;
};
/**
 * Territory and influence in one BFS from the pawns (areas without pawns score for nobody, so they can be skipped):
 * fills POINTS, BIGGEST, INF, COUNTS and returns whether the board is still contested (same as terr + infl).
 */
export function terrInfl(p: Pos): boolean {
  const { walls } = p;
  MDIST.fill(127);
  MASK.fill(0);
  let head = 0;
  let tail = 0;
  const pawns = p.pawns;
  for (let pawn = 0; pawn < pawns; pawn += 1) {
    const cell = p.cell[pawn] as number;
    MDIST[cell] = 0;
    MASK[cell] = 1 << (p.owner[pawn] as number);
    LABEL[cell] = pawn;
    UF[pawn] = pawn;
    LCOUNT[pawn] = 1;
    queue[tail++] = cell;
  }
  while (head < tail) {
    const cell = queue[head++] as number;
    const next = (MDIST[cell] as number) + 1;
    const mask = MASK[cell] as number;
    const label = LABEL[cell] as number;
    for (let d = 0; d < 4; d += 1) {
      const to = NEIGHBOR[cell * 4 + d] as number;
      if (to < 0 || walls[EDGE[cell * 4 + d] as number] === 1) continue;
      const dt = MDIST[to] as number;
      if (dt === 127) {
        MDIST[to] = next;
        MASK[to] = mask;
        LABEL[to] = label;
        LCOUNT[label] = (LCOUNT[label] as number) + 1;
        queue[tail++] = to;
      } else {
        if (dt === next) MASK[to] = (MASK[to] as number) | mask;
        const other = LABEL[to] as number;
        if (other !== label) {
          const a = find(label);
          const b = find(other);
          if (a !== b) UF[a] = b;
        }
      }
    }
  }
  COUNTS[0] = 0;
  COUNTS[1] = 0;
  COUNTS[2] = 0;
  COUNTS[3] = 0;
  for (let cell = 0; cell < TOTAL; cell += 1) {
    const who = OWNER_OF_MASK[MASK[cell] as number] as number;
    INF[cell] = who;
    if (who >= 0) COUNTS[who] = (COUNTS[who] as number) + 1;
  }
  for (let pawn = 0; pawn < pawns; pawn += 1) {
    ROWN[pawn] = -1;
    RSIZE[pawn] = 0;
  }
  for (let pawn = 0; pawn < pawns; pawn += 1) {
    const root = find(pawn);
    RSIZE[root] = (RSIZE[root] as number) + (LCOUNT[pawn] as number);
    const had = ROWN[root] as number;
    const seat = p.owner[pawn] as number;
    ROWN[root] = had === -1 || had === seat ? seat : -2;
  }
  POINTS.fill(0);
  BIGGEST.fill(0);
  let shared = false;
  for (let pawn = 0; pawn < pawns; pawn += 1) {
    if (UF[pawn] !== pawn) continue;
    const seat = ROWN[pawn] as number;
    if (seat === -2) {
      shared = true;
      continue;
    }
    const area = RSIZE[pawn] as number;
    POINTS[seat] = (POINTS[seat] as number) + area;
    if (area > (BIGGEST[seat] as number)) BIGGEST[seat] = area;
  }
  if (!shared) return false;
  for (let seat = 0; seat < p.seats; seat += 1) {
    for (let pawn = 0; pawn < pawns; pawn += 1) {
      if (p.owner[pawn] !== seat) continue;
      if (ROWN[find(pawn)] === -2 && pawnCanMove(p, pawn)) return true;
    }
  }
  return false;
}

const pop = (x: number): number => {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return Math.imul(x, 0x01010101) >>> 24;
};
/** Seat-owned influence sets after terrInflBits: OWN[2*s] lo, OWN[2*s+1] hi. */
export const OWN = new Int32Array(8);
const FL = new Int32Array(4);
const FH = new Int32Array(4);
const NL = new Int32Array(4);
const NH = new Int32Array(4);
const RL = new Int32Array(8);
const RH = new Int32Array(8);
const RS = new Int32Array(8);
const RO = new Int8Array(8);
const PR = new Int8Array(8);

/** Bitboard territory + influence: same POINTS, BIGGEST, COUNTS, contested as terrInfl; fills OWN instead of INF. */
export function terrInflBits(p: Pos): boolean {
  const m = p.m;
  const eL = m[0] as number;
  const eH = m[1] as number;
  const sL = m[2] as number;
  const sH = m[3] as number;
  const n = p.seats;
  const pawns = p.pawns;
  for (let s = 0; s < 4; s += 1) {
    FL[s] = 0;
    FH[s] = 0;
  }
  for (let pawn = 0; pawn < pawns; pawn += 1) {
    const cell = p.cell[pawn] as number;
    const o = p.owner[pawn] as number;
    if (CELL_WORD[cell] === 0) FL[o] = (FL[o] as number) | (CELL_BIT[cell] as number);
    else FH[o] = (FH[o] as number) | (CELL_BIT[cell] as number);
  }
  let vL = 0;
  let vH = 0;
  for (let s = 0; s < n; s += 1) {
    vL |= FL[s] as number;
    vH |= FH[s] as number;
    OWN[2 * s] = FL[s] as number;
    OWN[2 * s + 1] = FH[s] as number;
    COUNTS[s] = pop(FL[s] as number) + pop(FH[s] as number);
  }
  for (;;) {
    let aL = 0;
    let aH = 0;
    for (let s = 0; s < n; s += 1) {
      const lo = FL[s] as number;
      const hi = FH[s] as number;
      if ((lo | hi) === 0) {
        NL[s] = 0;
        NH[s] = 0;
        continue;
      }
      const sl = lo & sL;
      const xl = ((lo & eL) << 1) | ((lo >>> 1) & eL) | (sl << 8) | (((lo >>> 8) | (hi << 24)) & sL);
      const xh = ((hi & eH) << 1) | ((hi >>> 1) & eH) | ((hi & sH) << 8) | (sl >>> 24) | ((hi >>> 8) & sH);
      const nl = xl & ~vL;
      const nh = xh & ~vH;
      NL[s] = nl;
      NH[s] = nh;
      aL |= nl;
      aH |= nh;
    }
    if ((aL | aH) === 0) break;
    for (let s = 0; s < n; s += 1) {
      let oL = 0;
      let oH = 0;
      for (let t = 0; t < n; t += 1) {
        if (t === s) continue;
        oL |= NL[t] as number;
        oH |= NH[t] as number;
      }
      const uL = (NL[s] as number) & ~oL;
      const uH = (NH[s] as number) & ~oH;
      if ((uL | uH) !== 0) {
        OWN[2 * s] = (OWN[2 * s] as number) | uL;
        OWN[2 * s + 1] = (OWN[2 * s + 1] as number) | uH;
        COUNTS[s] = (COUNTS[s] as number) + pop(uL) + pop(uH);
      }
      FL[s] = NL[s] as number;
      FH[s] = NH[s] as number;
    }
    vL |= aL;
    vH |= aH;
  }
  // areas holding pawns, by flood fill from each pawn not yet inside a found area
  let regions = 0;
  for (let pawn = 0; pawn < pawns; pawn += 1) {
    const cell = p.cell[pawn] as number;
    const word = CELL_WORD[cell] as number;
    const bit = CELL_BIT[cell] as number;
    let found = -1;
    for (let r = 0; r < regions; r += 1) {
      if (((word === 0 ? (RL[r] as number) : (RH[r] as number)) & bit) !== 0) {
        found = r;
        break;
      }
    }
    if (found < 0) {
      let lo = word === 0 ? bit : 0;
      let hi = word === 0 ? 0 : bit;
      for (;;) {
        const sl = lo & sL;
        const xl = lo | ((lo & eL) << 1) | ((lo >>> 1) & eL) | (sl << 8) | (((lo >>> 8) | (hi << 24)) & sL);
        const xh = hi | ((hi & eH) << 1) | ((hi >>> 1) & eH) | ((hi & sH) << 8) | (sl >>> 24) | ((hi >>> 8) & sH);
        if (xl === lo && xh === hi) break;
        lo = xl;
        hi = xh;
      }
      found = regions;
      RL[regions] = lo;
      RH[regions] = hi;
      RS[regions] = pop(lo) + pop(hi);
      RO[regions] = -1;
      regions += 1;
    }
    PR[pawn] = found;
    const had = RO[found] as number;
    const seat = p.owner[pawn] as number;
    RO[found] = had === -1 || had === seat ? seat : -2;
  }
  POINTS.fill(0);
  BIGGEST.fill(0);
  let shared = false;
  for (let r = 0; r < regions; r += 1) {
    const seat = RO[r] as number;
    if (seat === -2) {
      shared = true;
      continue;
    }
    const area = RS[r] as number;
    POINTS[seat] = (POINTS[seat] as number) + area;
    if (area > (BIGGEST[seat] as number)) BIGGEST[seat] = area;
  }
  if (!shared) return false;
  for (let seat = 0; seat < n; seat += 1) {
    for (let pawn = 0; pawn < pawns; pawn += 1) {
      if (p.owner[pawn] !== seat) continue;
      if (RO[PR[pawn] as number] === -2 && pawnCanMove(p, pawn)) return true;
    }
  }
  return false;
}

/** Open edges from the seat's influence cells to cells it does not hold (after terrInflBits). */
export function gapsBits(p: Pos, seat: number): number {
  const m = p.m;
  const eL = m[0] as number;
  const eH = m[1] as number;
  const sL = m[2] as number;
  const sH = m[3] as number;
  const oL = OWN[2 * seat] as number;
  const oH = OWN[2 * seat + 1] as number;
  // east and west
  let g = pop(oL & eL & ~(oL >>> 1)) + pop(oH & eH & ~(oH >>> 1));
  g += pop(oL & (eL << 1) & ~(oL << 1)) + pop(oH & (eH << 1) & ~(oH << 1));
  // south: neighbour below
  g += pop(oL & sL & ~((oL >>> 8) | (oH << 24))) + pop(oH & sH & ~(oH >>> 8));
  // north: open edge above is the south edge of the row above
  const nL = sL << 8;
  const nH = (sH << 8) | (sL >>> 24);
  g += pop(oL & nL & ~(oL << 8)) + pop(oH & nH & ~((oH << 8) | (oL >>> 24)));
  return g;
}

function ownerBits(cell: number, n: number): number {
  const word = CELL_WORD[cell] as number;
  const bit = CELL_BIT[cell] as number;
  for (let s = 0; s < n; s += 1) if (((OWN[2 * s + word] as number) & bit) !== 0) return s;
  return -1;
}

export function gapsOf(p: Pos, mine: number): number {
  let gaps = 0;
  for (let cell = 0; cell < TOTAL; cell += 1) {
    if (INF[cell] !== mine) continue;
    for (let d = 0; d < 4; d += 1) {
      const other = NEIGHBOR[cell * 4 + d] as number;
      if (other >= 0 && p.walls[EDGE[cell * 4 + d] as number] !== 1 && INF[other] !== mine) gaps += 1;
    }
  }
  return gaps;
}

function leadOf(values: ArrayLike<number>, n: number, mine: number): number {
  let best = -Infinity;
  for (let seat = 0; seat < n; seat += 1) {
    if (seat !== mine && (values[seat] as number) > best) best = values[seat] as number;
  }
  return (values[mine] as number) - best;
}
const weighted = new Float64Array(4);

/** The expert's outlook. Returns value; sets LAST_SETTLED and LAST_LIVE. */
export let LAST_SETTLED = 0;
export let LAST_LIVE = false;
export function outlookFast(p: Pos, mine: number, built: number, reply: boolean, w: Weights = EXPERT): number {
  const contested = terrInflBits(p);
  LAST_SETTLED = POINTS[mine] as number;
  const n = p.seats;
  if (!contested) {
    LAST_LIVE = false;
    for (let seat = 0; seat < n; seat += 1) weighted[seat] = (POINTS[seat] as number) + (BIGGEST[seat] as number) / 100;
    const margin = leadOf(weighted, n, mine);
    return margin + (margin > 0 ? w.decided : margin === 0 ? w.decided / 2 : reply ? -w.decided : w.closing);
  }
  LAST_LIVE = true;
  const a = built >= 0 ? ownerBits(EDGE_A[built] as number, n) : -1;
  const b = built >= 0 ? ownerBits(EDGE_B[built] as number, n) : -1;
  const gaps = gapsBits(p, mine);
  return leadOf(COUNTS, n, mine) - gaps * w.openBorder + (a !== b ? 0 : a === mine ? -w.clutter : a >= 0 ? w.clutter / 2 : 0);
}

/** Outlook of every seat at once (built -1), as the expert's three-seat leaf computes them. */
export function leafAll(p: Pos, last: number, w: Weights = EXPERT): number[] {
  const n = p.seats;
  const values = Array<number>(n);
  const contested = terrInflBits(p);
  if (!contested) {
    for (let seat = 0; seat < n; seat += 1) weighted[seat] = (POINTS[seat] as number) + (BIGGEST[seat] as number) / 100;
    for (let id = 0; id < n; id += 1) {
      const margin = leadOf(weighted, n, id);
      values[id] = margin + (margin > 0 ? w.decided : margin === 0 ? w.decided / 2 : id !== last ? -w.decided : w.closing);
    }
    return values;
  }
  for (let id = 0; id < n; id += 1) values[id] = leadOf(COUNTS, n, id) - gapsBits(p, id) * w.openBorder + 0;
  return values;
}

// ---- prospects ----
export interface FastList {
  /** packed turns: from, to, brk, wall */
  t: Int16Array;
  value: Float64Array;
  toll: Float64Array;
  live: Uint8Array;
  /** indices sorted best first (stable) */
  order: Int32Array;
  n: number;
}
const MAXT = 400;
export function newList(): FastList {
  return {
    t: new Int16Array(MAXT * 4),
    value: new Float64Array(MAXT),
    toll: new Float64Array(MAXT),
    live: new Uint8Array(MAXT),
    order: new Int32Array(MAXT),
    n: 0,
  };
}
const lists: FastList[] = [];
/** A scratch list for a depth (reused). */
export function listAt(depth: number): FastList {
  while (lists.length <= depth) lists.push(newList());
  return lists[depth] as FastList;
}

/** Fills `list` with the expert's one-turn reading of every turn of `seat`, then orders the top `keep` stably. */
export function prospectsFast(p: Pos, seat: number, priced: boolean, list: FastList, keep: number, w: Weights = EXPERT): number {
  terrInflBits(p);
  const held = POINTS[seat] as number;
  let sealed = 0;
  for (let s = 0; s < p.seats; s += 1) sealed += POINTS[s] as number;
  const cost = priced ? Math.max(w.breakCost, w.breakOpen * (1 - sealed / TOTAL)) : w.breakCost;
  const n = genTurns(p, seat, list.t);
  list.n = n;
  const { t } = list;
  for (let i = 0; i < n; i += 1) {
    const from = t[i * 4] as number;
    const to = t[i * 4 + 1] as number;
    const brk = t[i * 4 + 2] as number;
    const wall = t[i * 4 + 3] as number;
    apply(p, from, to, brk, wall);
    const value = outlookFast(p, seat, wall, false, w);
    undo(p, from, to, brk, wall);
    const live = LAST_LIVE;
    const toll = (brk >= 0 ? cost : 0) + (live ? Math.max(0, held - LAST_SETTLED) * w.cutCost : 0);
    list.toll[i] = toll;
    list.live[i] = live ? 1 : 0;
    list.value[i] = value - toll;
  }
  // stable top-k selection (equal to a stable sort's first k)
  const k = Math.min(keep, n);
  const used = usedBuf;
  used.fill(0, 0, n);
  for (let r = 0; r < k; r += 1) {
    let best = -1;
    let bv = -Infinity;
    for (let i = 0; i < n; i += 1) {
      if (used[i] === 1) continue;
      const v = list.value[i] as number;
      if (best < 0 || v > bv) {
        best = i;
        bv = v;
      }
    }
    used[best] = 1;
    list.order[r] = best;
  }
  return k;
}
const usedBuf = new Uint8Array(MAXT);

// ---- the expert's three-seat reading (max^n over own lead) ----
function readN(p: Pos, root: number, plies: readonly number[], depth: number, turn: number, last: number, w: Weights): number[] {
  if (depth === plies.length) return leafAll(p, last, w);
  const n = p.seats;
  const mover = (root + turn) % n;
  const list = listAt(depth);
  const k = prospectsFast(p, mover, true, list, plies[depth] as number, w);
  if (!list.n) return readN(p, root, plies, depth + 1, turn + 1, last, w);
  let best: number[] | null = null;
  for (let r = 0; r < k; r += 1) {
    const i = list.order[r] as number;
    const from = list.t[i * 4] as number;
    const to = list.t[i * 4 + 1] as number;
    const brk = list.t[i * 4 + 2] as number;
    const wall = list.t[i * 4 + 3] as number;
    const toll = list.toll[i] as number;
    const live = list.live[i] === 1;
    apply(p, from, to, brk, wall);
    const values = live ? readN(p, root, plies, depth + 1, turn + 1, mover, w) : leafAll(p, mover, w);
    undo(p, from, to, brk, wall);
    values[mover] = (values[mover] as number) - toll;
    if (!best || (values[mover] as number) > (best[mover] as number)) best = values;
  }
  return best as number[];
}

// ---- the expert's two-seat reading (alpha-beta) ----
function ended2(p: Pos, root: number, mine: boolean, w: Weights): number {
  return outlookFast(p, root, -1, !mine, w);
}
function read2(p: Pos, root: number, plies: readonly number[], depth: number, turn: number, low: number, high: number, lastMine: boolean, w: Weights): number {
  if (depth === plies.length) return ended2(p, root, lastMine, w);
  const mover = (root + turn) % p.seats;
  const mine = mover === root;
  const list = listAt(depth);
  const k = prospectsFast(p, mover, true, list, plies[depth] as number, w);
  if (!list.n) return read2(p, root, plies, depth + 1, turn + 1, low, high, lastMine, w);
  // copy the top k out: deeper levels reuse other list slots, but this level's slot stays ours
  let alpha = low;
  let beta = high;
  let best = mine ? -Infinity : Infinity;
  for (let r = 0; r < k; r += 1) {
    const i = list.order[r] as number;
    const from = list.t[i * 4] as number;
    const to = list.t[i * 4 + 1] as number;
    const brk = list.t[i * 4 + 2] as number;
    const wall = list.t[i * 4 + 3] as number;
    const toll = list.toll[i] as number;
    apply(p, from, to, brk, wall);
    const value = list.live[i] === 1 ? read2(p, root, plies, depth + 1, turn + 1, alpha, beta, mine, w) : ended2(p, root, mine, w);
    undo(p, from, to, brk, wall);
    if (mine) {
      best = Math.max(best, value - toll);
      alpha = Math.max(alpha, best);
    } else {
      best = Math.min(best, value);
      beta = Math.min(beta, best);
    }
    if (alpha >= beta) break;
  }
  return best;
}

export interface FastRanked {
  from: number;
  to: number;
  brk: number;
  wall: number;
  value: number;
}

/** The expert's ranked roots (search order), values as `search` returns them (exact=false). */
export function searchFast(p: Pos, seat: number, plies: readonly number[] = EXPERT_PLIES, w: Weights = EXPERT): FastRanked[] {
  // root list lives in its own slot so deeper reads cannot clobber it
  const root = rootList;
  const k = prospectsFast(p, seat, true, root, plies[0] as number, w);
  const out: FastRanked[] = [];
  const turns: number[][] = [];
  for (let r = 0; r < k; r += 1) {
    const i = root.order[r] as number;
    turns.push([root.t[i * 4] as number, root.t[i * 4 + 1] as number, root.t[i * 4 + 2] as number, root.t[i * 4 + 3] as number, root.toll[i] as number, root.live[i] as number]);
  }
  if (p.seats >= 3) {
    for (const [from, to, brk, wall, toll, live] of turns as [number, number, number, number, number, number][]) {
      apply(p, from, to, brk, wall);
      const values = live === 1 ? readN(p, seat, plies, 1, 1, seat, w) : leafAll(p, seat, w);
      undo(p, from, to, brk, wall);
      out.push({ from, to, brk, wall, value: (values[seat] as number) - toll });
    }
    return out;
  }
  let best = -Infinity;
  for (const [from, to, brk, wall, toll, live] of turns as [number, number, number, number, number, number][]) {
    const low = best === -Infinity ? -Infinity : best + toll - 1e-9;
    apply(p, from, to, brk, wall);
    const value = (live === 1 ? read2(p, seat, plies, 1, 1, low, Infinity, true, w) : ended2(p, seat, true, w)) - toll;
    undo(p, from, to, brk, wall);
    best = Math.max(best, value);
    out.push({ from, to, brk, wall, value });
  }
  return out;
}
const rootList = newList();

/** The expert's move on a move turn (exactly expertTurn's choice). */
export function expertMoveFast(p: Pos, seat: number, plies: readonly number[] = EXPERT_PLIES, w: Weights = EXPERT): FastRanked | null {
  const ranked = searchFast(p, seat, plies, w);
  if (!ranked.length) return null;
  let best = -Infinity;
  for (const entry of ranked) best = Math.max(best, entry.value);
  return ranked.find((entry) => entry.value >= best) ?? null;
}

export const turnOf = (r: { from: number; to: number; brk: number; wall: number }): Turn => ({ from: r.from, to: r.to, brk: r.brk, wall: r.wall });
