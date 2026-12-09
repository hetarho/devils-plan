// Deep: a time-managed iterative-deepening alpha-beta search for Wall Go.
//
// The board is copied into module-level typed arrays and bitboards and searched with make/unmake (no allocation in the
// hot path). The 7x7 board lives in two 32-bit words (rows 0-3 and rows 4-6, eight bits a row); open edges are kept as
// masks, so one layered flood per node gives each seat's reach (the end-of-board test), the cells it reaches first and
// its open borders (the evaluation). A Zobrist-keyed transposition table, killer moves and a history table order the
// moves. Two seats: minimax (the rival minimises our value; a skipped seat simply moves again). Three seats (the first
// board of the three-player game): a paranoid reading where both rivals minimise our standing, which only counts first.
import { DONE, EDGE, EDGES, NEIGHBOR, SETUP, SQUARE, TOTAL, after, setupKinds, type Board, type Turn } from '../core.ts';
import { placements } from '../expert.ts';
import type { WallStrategy } from '../lab.ts';

const NB = NEIGHBOR;
const ED = EDGE;
const MAXP = 12;
const MAXPLY = 48;
const MAXM = 256;
const INF = 1e9;
const WIN = 1000;

// ---------------------------------------------------------------- Zobrist keys (fixed seed: deterministic, not random)
let zseed = 0x2545f491;
const zr = (): number => {
  zseed ^= zseed << 13;
  zseed >>>= 0;
  zseed ^= zseed >>> 17;
  zseed ^= zseed << 5;
  zseed >>>= 0;
  return zseed | 0;
};
const ZW1 = new Int32Array(EDGES);
const ZW2 = new Int32Array(EDGES);
const ZP1 = new Int32Array(6 * TOTAL);
const ZP2 = new Int32Array(6 * TOTAL);
const ZS1 = new Int32Array(3);
const ZS2 = new Int32Array(3);
const ZB1 = new Int32Array(3);
const ZB2 = new Int32Array(3);
const ZR1 = new Int32Array(4);
const ZR2 = new Int32Array(4);
for (const table of [ZW1, ZW2, ZP1, ZP2, ZS1, ZS2, ZB1, ZB2, ZR1, ZR2]) {
  for (let i = 0; i < table.length; i += 1) table[i] = zr();
}

// ---------------------------------------------------------------- bit layout
/** CW[cell]: 0 for the low word (rows 0-3), 1 for the high word (rows 4-6); CBIT[cell]: the cell's bit in its word. */
const CW = new Uint8Array(TOTAL);
const CBIT = new Int32Array(TOTAL);
for (let c = 0; c < TOTAL; c += 1) {
  const y = Math.floor(c / 7);
  CW[c] = y < 4 ? 0 : 1;
  CBIT[c] = 1 << ((y & 3) * 8 + (c % 7));
}

const pc = (v: number): number => {
  let x = v - ((v >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return Math.imul(x, 0x01010101) >>> 24;
};

// open edges: east side of a cell (OEL/OEH), south side (OSL/OSH)
let OEL = 0;
let OEH = 0;
let OSL = 0;
let OSH = 0;
/** One step over open edges from the cells (fl, fh): the low and the high word. */
const exL = (fl: number, fh: number): number =>
  ((fl & OEL) << 1) | ((fl >>> 1) & OEL) | ((fl & OSL) << 8) | (((fl >>> 8) | (fh << 24)) & OSL);
const exH = (fl: number, fh: number): number =>
  ((fh & OEH) << 1) | ((fh >>> 1) & OEH) | ((fh & OSH) << 8) | ((fl & OSL) >>> 24) | ((fh >>> 8) & OSH);

// single steps in one direction over open edges
const eL = (l: number): number => (l & OEL) << 1;
const eH = (h: number): number => (h & OEH) << 1;
const wL = (l: number): number => (l >>> 1) & OEL;
const wH = (h: number): number => (h >>> 1) & OEH;
const sL = (l: number): number => (l & OSL) << 8;
const sH = (l: number, h: number): number => ((h & OSH) << 8) | ((l & OSL) >>> 24);
const nL = (l: number, h: number): number => ((l >>> 8) | (h << 24)) & OSL;
const nH = (h: number): number => (h >>> 8) & OSH;
let RL = 0;
let RH = 0;
/** Cells one square-pawn turn away (one or two cells straight), pawns ignored: RL/RH. */
function stepSquare(fl: number, fh: number): void {
  const e1l = eL(fl);
  const e1h = eH(fh);
  const w1l = wL(fl);
  const w1h = wH(fh);
  const s1l = sL(fl);
  const s1h = sH(fl, fh);
  const n1l = nL(fl, fh);
  const n1h = nH(fh);
  RL = e1l | eL(e1l) | w1l | wL(w1l) | s1l | sL(s1l) | n1l | nL(n1l, n1h);
  RH = e1h | eH(e1h) | w1h | wH(w1h) | s1h | sH(s1l, s1h) | n1h | nH(n1h);
}
/** Cells one round-pawn turn away (one cell, or one cell and a side step), pawns ignored: RL/RH. */
function stepRound(fl: number, fh: number): void {
  const hl = eL(fl) | wL(fl);
  const hh = eH(fh) | wH(fh);
  const vl = sL(fl) | nL(fl, fh);
  const vh = sH(fl, fh) | nH(fh);
  RL = hl | vl | sL(hl) | nL(hl, hh) | eL(vl) | wL(vl);
  RH = hh | vh | sH(hl, hh) | nH(hh) | eH(vh) | wH(vh);
}

function wallBit(e: number, on: boolean): void {
  if (e < TOTAL) {
    const b = CBIT[e] as number;
    if (CW[e] === 0) OEL = on ? OEL & ~b : OEL | b;
    else OEH = on ? OEH & ~b : OEH | b;
  } else {
    const c = e - TOTAL;
    const b = CBIT[c] as number;
    if (CW[c] === 0) OSL = on ? OSL & ~b : OSL | b;
    else OSH = on ? OSH & ~b : OSH | b;
  }
}

// ---------------------------------------------------------------- search state
const W = new Uint8Array(EDGES);
const OCC = new Int8Array(TOTAL);
const PC = new Int8Array(MAXP);
const PO = new Int8Array(MAXP);
const PK = new Int8Array(MAXP);
const BR = new Uint8Array(3);
const LEAD = new Int8Array(3);
const PML = new Int32Array(3);
const PMH = new Int32Array(3);
/** Pawn cells by seat and kind: index seat * 2 + kind. */
const PKL = new Int32Array(6);
const PKH = new Int32Array(6);
let NP = 0;
let SEATS = 2;
let STM = 0;
let ROOT = 0;
let H1 = 0;
let H2 = 0;
let SALT = 0;
/** On the duel board of a three-player game a tie goes to the lower lead; in a two-player game it is a draw. */
let TIE_TO_LEAD = false;

const U_STM = new Int8Array(MAXPLY);
const U_BR = new Uint8Array(MAXPLY);
const U_H1 = new Int32Array(MAXPLY);
const U_H2 = new Int32Array(MAXPLY);

function load(board: Board, root: number): void {
  W.set(board.walls);
  OCC.fill(-1);
  NP = board.cell.length;
  SEATS = board.seats;
  H1 = (ZR1[root] as number) ^ Math.imul(SEATS, 0x1f123bb5) ^ SALT ^ (TIE_TO_LEAD ? 0x5bd1e995 : 0);
  H2 = ZR2[root] as number;
  OEL = 0;
  OEH = 0;
  OSL = 0;
  OSH = 0;
  for (let c = 0; c < TOTAL; c += 1) {
    const x = c % 7;
    const y = Math.floor(c / 7);
    const b = CBIT[c] as number;
    if (x < 6 && W[c] === 0) {
      if (CW[c] === 0) OEL |= b;
      else OEH |= b;
    }
    if (y < 6 && W[TOTAL + c] === 0) {
      if (CW[c] === 0) OSL |= b;
      else OSH |= b;
    }
  }
  for (let e = 0; e < EDGES; e += 1) {
    if (W[e] === 1) {
      H1 ^= ZW1[e] as number;
      H2 ^= ZW2[e] as number;
    }
  }
  PML.fill(0);
  PMH.fill(0);
  PKL.fill(0);
  PKH.fill(0);
  for (let p = 0; p < NP; p += 1) {
    const c = board.cell[p] as number;
    PC[p] = c;
    PO[p] = board.owner[p] as number;
    PK[p] = board.kind[p] as number;
    OCC[c] = p;
    const s = PO[p] as number;
    const sk = s * 2 + (PK[p] as number);
    if (CW[c] === 0) {
      PML[s] = (PML[s] as number) | (CBIT[c] as number);
      PKL[sk] = (PKL[sk] as number) | (CBIT[c] as number);
    } else {
      PMH[s] = (PMH[s] as number) | (CBIT[c] as number);
      PKH[sk] = (PKH[sk] as number) | (CBIT[c] as number);
    }
    const k = sk * TOTAL + c;
    H1 ^= ZP1[k] as number;
    H2 ^= ZP2[k] as number;
  }
  for (let s = 0; s < 3; s += 1) {
    BR[s] = s < SEATS && board.breaker[s] ? 1 : 0;
    LEAD[s] = s < SEATS ? (board.lead[s] as number) : 9;
    if (BR[s]) {
      H1 ^= ZB1[s] as number;
      H2 ^= ZB2[s] as number;
    }
  }
  STM = board.turn;
  ROOT = root;
  H1 ^= ZS1[STM] as number;
  H2 ^= ZS2[STM] as number;
}

// ---------------------------------------------------------------- move generation
// A turn is packed as from | to << 6 | wall << 12 | (brk + 1) << 19.
const MV = new Int32Array(MAXPLY * MAXM);
const SEEN = new Int32Array(TOTAL * (EDGES + 1));
let stamp = 0;

function addWalls(from: number, to: number, brk: number, n: number): number {
  const b = to * 4;
  const head = from | (to << 6) | ((brk + 1) << 19);
  for (let d = 0; d < 4; d += 1) {
    const e = ED[b + d] as number;
    if (e >= 0 && (W[e] === 0 || e === brk)) MV[n++] = head | (e << 12);
  }
  return n;
}

function two(from: number, mid: number, e1: number, w1: number, d1: number, br: number, n: number): number {
  const to = NB[mid * 4 + d1] as number;
  if (to < 0 || (OCC[to] as number) >= 0) return n;
  const e2 = ED[mid * 4 + d1] as number;
  const w2 = W[e2] as number;
  if (w1 === 1 && w2 === 1) return n;
  const brk = w1 === 1 ? e1 : w2 === 1 ? e2 : -1;
  if (brk >= 0 && br === 0) return n;
  const key = to * (EDGES + 1) + brk + 1;
  if (SEEN[key] === stamp) return n;
  SEEN[key] = stamp;
  return addWalls(from, to, brk, n);
}

/** Writes every turn of the seat at MV[base..]; returns the count. */
function gen(seat: number, base: number): number {
  let n = base;
  const br = BR[seat] as number;
  for (let p = 0; p < NP; p += 1) {
    if (PO[p] !== seat) continue;
    const from = PC[p] as number;
    const square = PK[p] === SQUARE;
    stamp += 1;
    for (let d = 0; d < 4; d += 1) {
      const mid = NB[from * 4 + d] as number;
      if (mid < 0 || (OCC[mid] as number) >= 0) continue;
      const e1 = ED[from * 4 + d] as number;
      const w1 = W[e1] as number;
      if (w1 === 0) n = addWalls(from, mid, -1, n);
      else if (br === 1) n = addWalls(from, mid, e1, n);
      if (square) n = two(from, mid, e1, w1, d, br, n);
      else {
        n = two(from, mid, e1, w1, (d + 1) & 3, br, n);
        n = two(from, mid, e1, w1, (d + 3) & 3, br, n);
      }
    }
  }
  return n - base;
}

function movePawnBits(s: number, sk: number, from: number, to: number): void {
  const bf = CBIT[from] as number;
  const bt = CBIT[to] as number;
  if (CW[from] === 0) {
    PML[s] = (PML[s] as number) & ~bf;
    PKL[sk] = (PKL[sk] as number) & ~bf;
  } else {
    PMH[s] = (PMH[s] as number) & ~bf;
    PKH[sk] = (PKH[sk] as number) & ~bf;
  }
  if (CW[to] === 0) {
    PML[s] = (PML[s] as number) | bt;
    PKL[sk] = (PKL[sk] as number) | bt;
  } else {
    PMH[s] = (PMH[s] as number) | bt;
    PKH[sk] = (PKH[sk] as number) | bt;
  }
}

function make(m: number, ply: number): void {
  const from = m & 63;
  const to = (m >> 6) & 63;
  const wall = (m >> 12) & 127;
  const brk = ((m >> 19) & 127) - 1;
  const s = STM;
  U_STM[ply] = s;
  U_BR[ply] = BR[s] as number;
  U_H1[ply] = H1;
  U_H2[ply] = H2;
  if (brk >= 0) {
    W[brk] = 0;
    wallBit(brk, false);
    H1 ^= ZW1[brk] as number;
    H2 ^= ZW2[brk] as number;
    if (BR[s] === 1) {
      BR[s] = 0;
      H1 ^= ZB1[s] as number;
      H2 ^= ZB2[s] as number;
    }
  }
  const p = OCC[from] as number;
  OCC[from] = -1;
  OCC[to] = p;
  PC[p] = to;
  const sk = s * 2 + (PK[p] as number);
  movePawnBits(s, sk, from, to);
  const k = sk * TOTAL;
  H1 ^= (ZP1[k + from] as number) ^ (ZP1[k + to] as number);
  H2 ^= (ZP2[k + from] as number) ^ (ZP2[k + to] as number);
  W[wall] = 1;
  wallBit(wall, true);
  H1 ^= ZW1[wall] as number;
  H2 ^= ZW2[wall] as number;
}

function unmake(m: number, ply: number): void {
  const from = m & 63;
  const to = (m >> 6) & 63;
  const wall = (m >> 12) & 127;
  const brk = ((m >> 19) & 127) - 1;
  W[wall] = 0;
  wallBit(wall, false);
  if (brk >= 0) {
    W[brk] = 1;
    wallBit(brk, true);
  }
  const p = OCC[to] as number;
  OCC[to] = -1;
  OCC[from] = p;
  PC[p] = from;
  STM = U_STM[ply] as number;
  movePawnBits(STM, STM * 2 + (PK[p] as number), to, from);
  BR[STM] = U_BR[ply] as number;
  H1 = U_H1[ply] as number;
  H2 = U_H2[ply] as number;
}

// ---------------------------------------------------------------- reach, the end of a board, first-reach ownership
const PTS = new Int32Array(3);
const BIG = new Int32Array(3);
/** Cells each seat reaches strictly first (walking distance over open edges, pawns ignored), from the last scan. */
const OWL = new Int32Array(3);
const OWH = new Int32Array(3);
const VL = new Int32Array(3);
const VH = new Int32Array(3);
const FL = new Int32Array(3);
const FH = new Int32Array(3);
/** Cells a seat reaches first by a single step (two seats, walked distance), from the last scan. */
const WKL = new Int32Array(3);
const WKH = new Int32Array(3);
/** Cells both seats reach at the same distance (two seats only), from the last scan. */
let TIEL = 0;
let TIEH = 0;

function pawnCanMove(p: number): boolean {
  const c = PC[p] as number;
  const br = BR[PO[p] as number] as number;
  for (let d = 0; d < 4; d += 1) {
    const to = NB[c * 4 + d] as number;
    if (to >= 0 && (OCC[to] as number) < 0 && (br === 1 || W[ED[c * 4 + d] as number] === 0)) return true;
  }
  return false;
}

function seatCanMove(s: number): boolean {
  for (let p = 0; p < NP; p += 1) if (PO[p] === s && pawnCanMove(p)) return true;
  return false;
}

const inMask = (c: number, lo: number, hi: number): boolean =>
  ((CW[c] === 0 ? lo : hi) & (CBIT[c] as number)) !== 0;

/** The largest area among the seat's pawns that lies inside (sl, sh). */
function biggest(s: number, sl: number, sh: number): number {
  let best = 0;
  let doneL = 0;
  let doneH = 0;
  for (let p = 0; p < NP; p += 1) {
    if (PO[p] !== s) continue;
    const c = PC[p] as number;
    if (!inMask(c, sl, sh) || inMask(c, doneL, doneH)) continue;
    let rl = CW[c] === 0 ? (CBIT[c] as number) : 0;
    let rh = CW[c] === 0 ? 0 : (CBIT[c] as number);
    let fl = rl;
    let fh = rh;
    while ((fl | fh) !== 0) {
      const nl = exL(fl, fh) & ~rl;
      const nh = exH(fl, fh) & ~rh;
      rl |= nl;
      rh |= nh;
      fl = nl;
      fh = nh;
    }
    doneL |= rl;
    doneH |= rh;
    const size = pc(rl) + pc(rh);
    if (size > best) best = size;
  }
  return best;
}

/**
 * After a turn by `mover`: floods every seat's reach and first-reach cells. Returns true when the board is over (PTS
 * and BIG filled); otherwise STM becomes the next seat that can move.
 */
function scan(mover: number): boolean {
  scans += 1;
  let sl: number;
  let sh: number;
  if (SEATS === 2 && P.ev === 1) {
    // distance in turns by pawn kind; each kind of each seat floods on its own
    let asl = PKL[0] as number;
    let ash = PKH[0] as number;
    let arl = PKL[1] as number;
    let arh = PKH[1] as number;
    let bsl = PKL[2] as number;
    let bsh = PKH[2] as number;
    let brl = PKL[3] as number;
    let brh = PKH[3] as number;
    let vasl = asl;
    let vash = ash;
    let varl = arl;
    let varh = arh;
    let vbsl = bsl;
    let vbsh = bsh;
    let vbrl = brl;
    let vbrh = brh;
    let val = PML[0] as number;
    let vah = PMH[0] as number;
    let vbl = PML[1] as number;
    let vbh = PMH[1] as number;
    let oal = val;
    let oah = vah;
    let obl = vbl;
    let obh = vbh;
    let tl = 0;
    let th = 0;
    while ((asl | ash | arl | arh | bsl | bsh | brl | brh) !== 0) {
      stepSquare(asl, ash);
      asl = RL & ~vasl;
      ash = RH & ~vash;
      vasl |= asl;
      vash |= ash;
      stepRound(arl, arh);
      arl = RL & ~varl;
      arh = RH & ~varh;
      varl |= arl;
      varh |= arh;
      stepSquare(bsl, bsh);
      bsl = RL & ~vbsl;
      bsh = RH & ~vbsh;
      vbsl |= bsl;
      vbsh |= bsh;
      stepRound(brl, brh);
      brl = RL & ~vbrl;
      brh = RH & ~vbrh;
      vbrl |= brl;
      vbrh |= brh;
      const nal = (asl | arl) & ~val;
      const nah = (ash | arh) & ~vah;
      const nbl = (bsl | brl) & ~vbl;
      const nbh = (bsh | brh) & ~vbh;
      val |= nal;
      vah |= nah;
      vbl |= nbl;
      vbh |= nbh;
      oal |= nal & ~vbl;
      oah |= nah & ~vbh;
      obl |= nbl & ~val;
      obh |= nbh & ~vah;
      tl |= nal & nbl;
      th |= nah & nbh;
    }
    OWL[0] = oal;
    OWH[0] = oah;
    OWL[1] = obl;
    OWH[1] = obh;
    VL[0] = val;
    VH[0] = vah;
    VL[1] = vbl;
    VH[1] = vbh;
    TIEL = tl;
    TIEH = th;
    sl = val & vbl;
    sh = vah & vbh;
  } else if (SEATS === 2) {
    let fal = PML[0] as number;
    let fah = PMH[0] as number;
    let fbl = PML[1] as number;
    let fbh = PMH[1] as number;
    let val = fal;
    let vah = fah;
    let vbl = fbl;
    let vbh = fbh;
    let oal = fal;
    let oah = fah;
    let obl = fbl;
    let obh = fbh;
    let tl = 0;
    let th = 0;
    // cells a seat reaches first by one step only (the rival arrives on the next layer)
    let pal = 0;
    let pah = 0;
    let pbl = 0;
    let pbh = 0;
    let wal = 0;
    let wah = 0;
    let wbl = 0;
    let wbh = 0;
    while ((fal | fah | fbl | fbh) !== 0) {
      const nal = exL(fal, fah) & ~val;
      const nah = exH(fal, fah) & ~vah;
      const nbl = exL(fbl, fbh) & ~vbl;
      const nbh = exH(fbl, fbh) & ~vbh;
      wal |= pal & nbl;
      wah |= pah & nbh;
      wbl |= pbl & nal;
      wbh |= pbh & nah;
      val |= nal;
      vah |= nah;
      vbl |= nbl;
      vbh |= nbh;
      pal = nal & ~vbl;
      pah = nah & ~vbh;
      pbl = nbl & ~val;
      pbh = nbh & ~vah;
      oal |= pal;
      oah |= pah;
      obl |= pbl;
      obh |= pbh;
      tl |= nal & nbl;
      th |= nah & nbh;
      fal = nal;
      fah = nah;
      fbl = nbl;
      fbh = nbh;
    }
    OWL[0] = oal;
    OWH[0] = oah;
    OWL[1] = obl;
    OWH[1] = obh;
    VL[0] = val;
    VH[0] = vah;
    VL[1] = vbl;
    VH[1] = vbh;
    TIEL = tl;
    TIEH = th;
    WKL[0] = wal;
    WKH[0] = wah;
    WKL[1] = wbl;
    WKH[1] = wbh;
    sl = val & vbl;
    sh = vah & vbh;
  } else {
    for (let s = 0; s < SEATS; s += 1) {
      FL[s] = PML[s] as number;
      FH[s] = PMH[s] as number;
      VL[s] = FL[s] as number;
      VH[s] = FH[s] as number;
      OWL[s] = FL[s] as number;
      OWH[s] = FH[s] as number;
    }
    for (;;) {
      let any = 0;
      for (let s = 0; s < SEATS; s += 1) any |= (FL[s] as number) | (FH[s] as number);
      if (any === 0) break;
      for (let s = 0; s < SEATS; s += 1) {
        const fl = FL[s] as number;
        const fh = FH[s] as number;
        const nl = exL(fl, fh) & ~(VL[s] as number);
        const nh = exH(fl, fh) & ~(VH[s] as number);
        FL[s] = nl;
        FH[s] = nh;
        VL[s] = (VL[s] as number) | nl;
        VH[s] = (VH[s] as number) | nh;
      }
      for (let s = 0; s < SEATS; s += 1) {
        let otherL = 0;
        let otherH = 0;
        for (let t = 0; t < SEATS; t += 1) {
          if (t === s) continue;
          otherL |= VL[t] as number;
          otherH |= VH[t] as number;
        }
        OWL[s] = (OWL[s] as number) | ((FL[s] as number) & ~otherL);
        OWH[s] = (OWH[s] as number) | ((FH[s] as number) & ~otherH);
      }
    }
    sl = 0;
    sh = 0;
    for (let s = 0; s < SEATS; s += 1) {
      for (let t = s + 1; t < SEATS; t += 1) {
        sl |= (VL[s] as number) & (VL[t] as number);
        sh |= (VH[s] as number) & (VH[t] as number);
      }
    }
  }
  if ((sl | sh) !== 0) {
    let contested = false;
    for (let p = 0; p < NP; p += 1) {
      if (inMask(PC[p] as number, sl, sh) && pawnCanMove(p)) {
        contested = true;
        break;
      }
    }
    if (contested) {
      for (let step = 1; step <= SEATS; step += 1) {
        const s = (mover + step) % SEATS;
        if (seatCanMove(s)) {
          H1 ^= (ZS1[STM] as number) ^ (ZS1[s] as number);
          H2 ^= (ZS2[STM] as number) ^ (ZS2[s] as number);
          STM = s;
          return false;
        }
      }
    }
  }
  for (let s = 0; s < SEATS; s += 1) {
    let otherL = 0;
    let otherH = 0;
    for (let t = 0; t < SEATS; t += 1) {
      if (t === s) continue;
      otherL |= VL[t] as number;
      otherH |= VH[t] as number;
    }
    const ol = (VL[s] as number) & ~otherL;
    const oh = (VH[s] as number) & ~otherH;
    PTS[s] = pc(ol) + pc(oh);
    BIG[s] = biggest(s, ol, oh);
  }
  return true;
}

/** Whether seat a ranks above seat b on a settled board. */
function above(a: number, b: number): boolean {
  const pa = PTS[a] as number;
  const pb = PTS[b] as number;
  if (pa !== pb) return pa > pb;
  const ba = BIG[a] as number;
  const bb = BIG[b] as number;
  if (ba !== bb) return ba > bb;
  return (LEAD[a] as number) < (LEAD[b] as number);
}

/** The value of a settled board for ROOT. */
function settledValue(): number {
  return settledFor(ROOT);
}

/** The value of a settled board for seat `me`. */
function settledFor(me: number): number {
  if (SEATS === 2) {
    const op = 1 - me;
    const diff = (PTS[me] as number) - (PTS[op] as number);
    const bd = (BIG[me] as number) - (BIG[op] as number);
    const margin = diff + bd / 100;
    if (diff > 0 || (diff === 0 && bd > 0)) return WIN + margin;
    if (diff === 0 && bd === 0) {
      if (!TIE_TO_LEAD) return 0;
      return (LEAD[me] as number) < (LEAD[op] as number) ? WIN : -WIN;
    }
    return -WIN + margin;
  }
  // three seats: only first place matters
  let first = true;
  let rival = -INF;
  for (let s = 0; s < SEATS; s += 1) {
    if (s === me) continue;
    if (above(s, me)) first = false;
    const v = (PTS[s] as number) + (BIG[s] as number) / 100;
    if (v > rival) rival = v;
  }
  const margin = (PTS[me] as number) + (BIG[me] as number) / 100 - rival;
  return first ? WIN + margin : -WIN + margin;
}

// ---------------------------------------------------------------- evaluation
/** Open edges with exactly one end in the cells (ol, oh). */
const border = (ol: number, oh: number): number =>
  pc(OEL & (ol ^ (ol >>> 1))) +
  pc(OEH & (oh ^ (oh >>> 1))) +
  pc(OSL & (ol ^ ((ol >>> 8) | (oh << 24)))) +
  pc(OSH & (oh ^ (oh >>> 8)));

export interface Params {
  /** Penalty per open border edge of a seat's reach. */
  gap: number;
  /** Target milliseconds per move decision. */
  ms: number;
  /** Nodes with at least this many plies left order their turns by the static value of each child. */
  ord: number;
  /** Principal-variation search (null windows after the first child). */
  pvs: number;
  /** Bonus for being the seat to move at a leaf. */
  tempo: number;
  /** Placement: 0 the expert's greedy cell, 1 a search over the best `pk` cells. */
  place: number;
  pk: number;
  /** Distance: 0 cells walked, 1 turns by pawn kind. */
  ev: number;
  /** Share of each equally-near cell credited to the seat to move. */
  tie: number;
  /** Deepest iteration (for measurements). */
  maxd: number;
  /** Late-move reduction in plies (0 off) and the first turn index it applies to. */
  lmr: number;
  lmrN: number;
  /** A new iteration starts only before this share of the time. */
  st: number;
  /** Turns picked best-first at a node; later ones keep generation order. */
  sortn: number;
  /** History key: 0 from, to and wall; 1 to and wall. */
  hist: number;
  /** Three seats: the cells a break still held is worth. */
  bv: number;
  /** Two seats: discount on a cell reached first by one step only. */
  weak: number;
  /** Three seats: 0 paranoid alpha-beta, 1 max^n with beams. */
  trio: number;
  /** max^n beam widths below the root, by ply. */
  b1: number;
  b2: number;
  b3: number;
}

const DEFAULTS: Params = { gap: 0.15, ms: 92, ord: 99, pvs: 1, tempo: 0, place: 1, pk: 10, ev: 0, tie: 0, maxd: 99, lmr: 0, lmrN: 4, st: 1, sortn: 8, hist: 0, bv: 12, weak: 0, trio: 0, b1: 10, b2: 6, b3: 4 };
let P: Params = { ...DEFAULTS };
const EPS = 1e-6;

/** What a break still held is worth (three seats): more while little of the board is sealed, as the expert prices it. */
let breakPrice = 0;
function priceBreaks(): void {
  if (SEATS !== 3 || P.bv <= 0) {
    breakPrice = 0;
    return;
  }
  let sealed = 0;
  for (let s = 0; s < SEATS; s += 1) {
    let otherL = 0;
    let otherH = 0;
    for (let t = 0; t < SEATS; t += 1) {
      if (t === s) continue;
      otherL |= VL[t] as number;
      otherH |= VH[t] as number;
    }
    sealed += pc((VL[s] as number) & ~otherL) + pc((VH[s] as number) & ~otherH);
  }
  breakPrice = Math.max(2.5, P.bv * (1 - sealed / TOTAL));
}

/** A seat's standing from the last scan: cells it reaches first less its open borders. */
const standing = (s: number): number => {
  const ol = OWL[s] as number;
  const oh = OWH[s] as number;
  return (
    pc(ol) +
    pc(oh) -
    P.gap * border(ol, oh) +
    (BR[s] as number) * breakPrice -
    (SEATS === 2 ? P.weak * (pc(WKL[s] as number) + pc(WKH[s] as number)) : 0)
  );
};

/** Static value of a live board for ROOT (uses the last scan). */
function evaluate(): number {
  const me = ROOT;
  if (SEATS === 2) {
    const edge = P.tempo + P.tie * (pc(TIEL) + pc(TIEH));
    return standing(me) - standing(1 - me) + (STM === me ? edge : -edge);
  }
  priceBreaks();
  let rival = -INF;
  for (let s = 0; s < SEATS; s += 1) {
    if (s === me) continue;
    const v = standing(s);
    if (v > rival) rival = v;
  }
  return standing(me) - rival;
}

// ---------------------------------------------------------------- transposition table
const TT_BITS = 20;
const TT_SIZE = 1 << TT_BITS;
const TT_MASK = TT_SIZE - 1;
/**
 * What a seat keeps between its turns of one match: the transposition table (TD holds depth + 1, 0 for an empty slot)
 * and the history table. They live in the match's `memo`; the module-level names point at the tables of the seat now
 * deciding.
 */
interface Tables {
  TK: Int32Array;
  TV: Float64Array;
  TM: Int32Array;
  TD: Int8Array;
  TF: Uint8Array;
  HIST: Int32Array;
}
const newTables = (): Tables => ({
  TK: new Int32Array(TT_SIZE),
  TV: new Float64Array(TT_SIZE),
  TM: new Int32Array(TT_SIZE),
  TD: new Int8Array(TT_SIZE),
  TF: new Uint8Array(TT_SIZE), // 1 exact, 2 lower bound, 3 upper bound
  HIST: new Int32Array(TOTAL * TOTAL * EDGES),
});
let TK = new Int32Array(0);
let TV = new Float64Array(0);
let TM = new Int32Array(0);
let TD = new Int8Array(0);
let TF = new Uint8Array(0);
let HIST = new Int32Array(0);
function bind(tables: Tables): void {
  ({ TK, TV, TM, TD, TF, HIST } = tables);
}
/** Tables for callers without a match memo (the scratch measurements). */
const loose = newTables();
bind(loose);
const EXACT = 1;
const LOWER = 2;
const UPPER = 3;

// ---------------------------------------------------------------- ordering tables
const KILL = new Int32Array(MAXPLY * 2);
const SC = new Float64Array(MAXPLY * MAXM);
const hidx = (m: number): number =>
  P.hist === 0
    ? ((m & 63) * TOTAL + ((m >> 6) & 63)) * EDGES + ((m >> 12) & 127)
    : ((m >> 6) & 63) * EDGES + ((m >> 12) & 127);

let nodes = 0;
let scans = 0;
let deadline = 0;
let stop = false;

function ab(depth: number, ply: number, alpha: number, beta: number): number {
  nodes += 1;
  if ((nodes & 127) === 0 && performance.now() > deadline) stop = true;
  if (stop) return 0;
  if (depth <= 0 || ply >= MAXPLY - 1) return evaluate();
  const slot = H1 & TT_MASK;
  let ttMove = 0;
  if (TD[slot] !== 0 && TK[slot] === H2) {
    ttMove = TM[slot] as number;
    if ((TD[slot] as number) > depth) {
      const v = TV[slot] as number;
      const f = TF[slot] as number;
      if (f === EXACT) return v;
      if (f === LOWER && v >= beta) return v;
      if (f === UPPER && v <= alpha) return v;
    }
  }
  const maxing = STM === ROOT;
  const base = ply * MAXM;
  const n = gen(STM, base);
  if (n === 0) return evaluate(); // cannot happen: scan only hands the turn to a seat that can move
  const k0 = KILL[ply * 2] as number;
  const k1 = KILL[ply * 2 + 1] as number;
  if (depth >= P.ord) {
    // static value of every child (for the seat to move), killers and the TT turn first
    const sign = maxing ? 1 : -1;
    for (let i = 0; i < n; i += 1) {
      const m = MV[base + i] as number;
      const mover = STM;
      make(m, ply);
      const v = scan(mover) ? settledValue() : evaluate();
      unmake(m, ply);
      SC[base + i] = m === ttMove ? 1e12 : m === k0 ? 1e11 : m === k1 ? 1e10 : sign * v;
    }
  } else {
    for (let i = 0; i < n; i += 1) {
      const m = MV[base + i] as number;
      SC[base + i] =
        m === ttMove ? 1e12 : m === k0 ? 1e11 : m === k1 ? 1e10 : (HIST[hidx(m)] as number);
    }
  }
  const a0 = alpha;
  const b0 = beta;
  let best = maxing ? -INF : INF;
  let bestMove = 0;
  for (let i = 0; i < n; i += 1) {
    // selection sort step (only the first few picks; the rest keep their order)
    let bi = i;
    let bs = SC[base + i] as number;
    if (i < P.sortn) for (let j = i + 1; j < n; j += 1) {
      const s = SC[base + j] as number;
      if (s > bs) {
        bs = s;
        bi = j;
      }
    }
    const m = MV[base + bi] as number;
    if (bi !== i) {
      MV[base + bi] = MV[base + i] as number;
      SC[base + bi] = SC[base + i] as number;
      MV[base + i] = m;
      SC[base + i] = bs;
    }
    const mover = STM;
    make(m, ply);
    let v: number;
    if (scan(mover)) v = settledValue();
    else if (P.pvs === 0 || i === 0 || depth === 1) v = ab(depth - 1, ply + 1, alpha, beta);
    else {
      // late turns at deep nodes are read shallower first and in full only when they look better
      const r = P.lmr > 0 && depth >= 3 && i >= P.lmrN && bs < 1e10 ? Math.min(P.lmr, depth - 2) : 0;
      if (maxing) {
        v = r > 0 ? ab(depth - 1 - r, ply + 1, alpha, alpha + EPS) : alpha + 1;
        if (v > alpha && !stop) v = ab(depth - 1, ply + 1, alpha, alpha + EPS);
        if (v > alpha && v < beta && !stop) v = ab(depth - 1, ply + 1, alpha, beta);
      } else {
        v = r > 0 ? ab(depth - 1 - r, ply + 1, beta - EPS, beta) : beta - 1;
        if (v < beta && !stop) v = ab(depth - 1, ply + 1, beta - EPS, beta);
        if (v < beta && v > alpha && !stop) v = ab(depth - 1, ply + 1, alpha, beta);
      }
    }
    unmake(m, ply);
    if (stop) return 0;
    if (maxing) {
      if (v > best) {
        best = v;
        bestMove = m;
        if (v > alpha) alpha = v;
      }
    } else if (v < best) {
      best = v;
      bestMove = m;
      if (v < beta) beta = v;
    }
    if (alpha >= beta) {
      if (m !== k0) {
        KILL[ply * 2 + 1] = k0;
        KILL[ply * 2] = m;
      }
      HIST[hidx(m)] = (HIST[hidx(m)] as number) + depth * depth;
      break;
    }
  }
  if (depth + 1 >= (TD[slot] as number) || TK[slot] !== H2) {
    TK[slot] = H2;
    TV[slot] = best;
    TM[slot] = bestMove;
    TD[slot] = depth + 1;
    TF[slot] = best <= a0 ? UPPER : best >= b0 ? LOWER : EXACT;
  }
  return best;
}

// ---------------------------------------------------------------- root
const RM = new Int32Array(MAXM);
const RV = new Float64Array(MAXM);
export interface Report {
  depth: number;
  nodes: number;
  value: number;
  ms: number;
}
export const last: Report = { depth: 0, nodes: 0, value: 0, ms: 0 };

const toTurn = (m: number): Turn => ({
  from: m & 63,
  to: (m >> 6) & 63,
  brk: ((m >> 19) & 127) - 1,
  wall: (m >> 12) & 127,
});

function sortRoot(n: number): void {
  // insertion sort by value, stable
  for (let i = 1; i < n; i += 1) {
    const m = RM[i] as number;
    const v = RV[i] as number;
    let j = i - 1;
    while (j >= 0 && (RV[j] as number) < v) {
      RM[j + 1] = RM[j] as number;
      RV[j + 1] = RV[j] as number;
      j -= 1;
    }
    RM[j + 1] = m;
    RV[j + 1] = v;
  }
}

/** Searches the move turn of `board` for `seat` until `ms` have passed. */
export function think(board: Board, seat: number, ms: number): Turn {
  const started = performance.now();
  deadline = started + ms;
  stop = false;
  nodes = 0;
  load(board, seat);
  const n = gen(STM, 0);
  for (let i = 0; i < n; i += 1) RM[i] = MV[i] as number;
  if (n === 1) return toTurn(RM[0] as number);
  KILL.fill(0);
  for (let i = 0; i < HIST.length; i += 1) HIST[i] = (HIST[i] as number) >> 3;
  // depth 1: every root turn by its static value
  for (let i = 0; i < n; i += 1) {
    const m = RM[i] as number;
    make(m, 0);
    RV[i] = scan(seat) ? settledValue() : evaluate();
    unmake(m, 0);
  }
  sortRoot(n);
  let bestMove = RM[0] as number;
  let bestValue = RV[0] as number;
  let depth = 1;
  for (let d = 2; d < MAXPLY - 2 && d <= P.maxd; d += 1) {
    if (Math.abs(bestValue) >= WIN - 60) break; // a decided board: deeper reading will not change the verdict
    if (performance.now() - started > ms * P.st) break;
    let alpha = -INF;
    let iterBest = 0;
    let iterValue = -INF;
    let done = 0;
    for (let i = 0; i < n; i += 1) {
      const m = RM[i] as number;
      make(m, 0);
      let v: number;
      if (scan(seat)) v = settledValue();
      else if (P.pvs === 0 || i === 0) v = ab(d - 1, 1, alpha, INF);
      else {
        v = ab(d - 1, 1, alpha, alpha + EPS);
        if (v > alpha && !stop) v = ab(d - 1, 1, alpha, INF);
      }
      unmake(m, 0);
      if (stop) break;
      done += 1;
      RV[i] = v;
      if (v > iterValue) {
        iterValue = v;
        iterBest = m;
      }
      if (v > alpha) alpha = v;
    }
    if (done === n) {
      bestMove = iterBest;
      bestValue = iterValue;
      depth = d;
      sortRoot(n);
      continue;
    }
    // interrupted: a root searched in full at the new depth that beat the previous best (searched first) is taken
    if (done > 1 && iterBest !== bestMove && iterValue > (RV[0] as number)) {
      bestMove = iterBest;
      bestValue = iterValue;
    }
    break;
  }
  last.depth = depth;
  last.nodes = nodes;
  last.value = bestValue;
  last.ms = performance.now() - started;
  return toTurn(bestMove);
}

// ---------------------------------------------------------------- three seats: max^n
// Every seat keeps the turn best for its own lead (its standing less the best rival's); a settled board is worth WIN to
// the seat ranked first. The root reads every turn; deeper plies read the best few by the mover's one-turn value.
const VEC = new Float64Array(MAXPLY * 3);
const STAND = new Float64Array(3);

function leafVector(out: number): void {
  priceBreaks();
  for (let s = 0; s < SEATS; s += 1) STAND[s] = standing(s);
  for (let s = 0; s < SEATS; s += 1) {
    let rival = -INF;
    for (let t = 0; t < SEATS; t += 1) if (t !== s && (STAND[t] as number) > rival) rival = STAND[t] as number;
    VEC[out + s] = (STAND[s] as number) - rival;
  }
}

function settledVector(out: number): void {
  for (let s = 0; s < SEATS; s += 1) VEC[out + s] = settledFor(s);
}

const beam = (ply: number): number => (ply <= 1 ? P.b1 : ply === 2 ? P.b2 : P.b3);

/** Fills VEC[ply*3..] with the max^n values of the current (live) board, `depth` turns deep. */
function maxn(depth: number, ply: number): void {
  const out = ply * 3;
  nodes += 1;
  if ((nodes & 15) === 0 && performance.now() > deadline) stop = true;
  if (stop) return;
  if (depth <= 0 || ply >= MAXPLY - 2) {
    leafVector(out);
    return;
  }
  const mover = STM;
  const base = ply * MAXM;
  const n = gen(mover, base);
  // the mover's one-turn value of every turn
  for (let i = 0; i < n; i += 1) {
    const m = MV[base + i] as number;
    make(m, ply);
    if (scan(mover)) SC[base + i] = settledFor(mover);
    else {
      leafVector(out + 3);
      SC[base + i] = VEC[out + 3 + mover] as number;
    }
    unmake(m, ply);
  }
  const width = Math.min(n, beam(ply));
  let best = -INF;
  for (let i = 0; i < width; i += 1) {
    let bi = i;
    let bs = SC[base + i] as number;
    for (let j = i + 1; j < n; j += 1) {
      if ((SC[base + j] as number) > bs) {
        bs = SC[base + j] as number;
        bi = j;
      }
    }
    const m = MV[base + bi] as number;
    if (bi !== i) {
      MV[base + bi] = MV[base + i] as number;
      SC[base + bi] = SC[base + i] as number;
      MV[base + i] = m;
      SC[base + i] = bs;
    }
    make(m, ply);
    const child = out + 3;
    if (scan(mover)) settledVector(child);
    else maxn(depth - 1, ply + 1);
    unmake(m, ply);
    if (stop) return;
    if ((VEC[child + mover] as number) > best) {
      best = VEC[child + mover] as number;
      for (let s = 0; s < SEATS; s += 1) VEC[out + s] = VEC[child + s] as number;
    }
  }
}

/** The max^n reading for three seats, deepening until the time is spent. */
function thinkMaxn(board: Board, seat: number, ms: number): Turn {
  const started = performance.now();
  deadline = started + ms;
  stop = false;
  nodes = 0;
  load(board, seat);
  const n = gen(STM, 0);
  for (let i = 0; i < n; i += 1) RM[i] = MV[i] as number;
  if (n === 1) return toTurn(RM[0] as number);
  for (let i = 0; i < n; i += 1) {
    const m = RM[i] as number;
    make(m, 0);
    if (scan(seat)) RV[i] = settledFor(seat);
    else {
      leafVector(3);
      RV[i] = VEC[3 + seat] as number;
    }
    unmake(m, 0);
  }
  sortRoot(n);
  let bestMove = RM[0] as number;
  let depth = 1;
  for (let d = 2; d < 12 && d <= P.maxd; d += 1) {
    if (performance.now() - started > ms * P.st) break;
    let iterBest = 0;
    let iterValue = -INF;
    let done = 0;
    for (let i = 0; i < n; i += 1) {
      const m = RM[i] as number;
      make(m, 0);
      let v: number;
      if (scan(seat)) v = settledFor(seat);
      else {
        maxn(d - 1, 1);
        v = VEC[3 + seat] as number;
      }
      unmake(m, 0);
      if (stop) break;
      done += 1;
      RV[i] = v;
      if (v > iterValue) {
        iterValue = v;
        iterBest = m;
      }
    }
    if (done === n) {
      bestMove = iterBest;
      depth = d;
      sortRoot(n);
      if (Math.abs(iterValue) >= WIN - 60) break;
      continue;
    }
    if (done > 1 && iterBest !== bestMove && iterValue > (RV[0] as number)) bestMove = iterBest;
    break;
  }
  last.depth = depth;
  last.nodes = nodes;
  last.ms = performance.now() - started;
  return toTurn(bestMove);
}

// ---------------------------------------------------------------- placement
/** The value for `root` of a board after a fixed-depth search, or NaN when the time ran out. */
function valueAt(board: Board, root: number, depth: number): number {
  if (board.phase === DONE) {
    // cannot happen right after the setup, but stay exact
    load(board, root);
    PTS.set(board.result?.points ?? [0, 0, 0]);
    BIG.set(board.result?.biggest ?? [0, 0, 0]);
    return settledValue();
  }
  load(board, root);
  const v = ab(depth, 0, -INF, INF);
  return stop ? Number.NaN : v;
}

/**
 * A placement by search: each of the best cells by the expert's count (and each kind still allowed) is completed with
 * greedy placements for every later pawn, then read by a fixed-depth search from the first move; deeper while time
 * remains. Values compare within one depth only.
 */
function placeSearch(board: Board, seat: number, ms: number): Turn {
  const started = performance.now();
  deadline = started + ms;
  stop = false;
  nodes = 0;
  const kinds = setupKinds(board);
  const cells = placements(board, seat).slice(0, Math.max(1, P.pk));
  const options: { turn: Turn; done: Board }[] = [];
  for (const { cell } of cells) {
    for (const kind of kinds) {
      const turn = { place: cell, kind };
      let next = after(board, turn);
      while (next.phase === SETUP) {
        const top = placements(next, next.turn)[0] as { cell: number };
        next = after(next, { place: top.cell, kind: setupKinds(next)[0] as number });
      }
      options.push({ turn, done: next });
    }
    if (performance.now() - started > ms * 0.5) break;
  }
  let best = (options[0] as { turn: Turn }).turn;
  for (let depth = 1; depth <= 8; depth += 1) {
    if (performance.now() - started > ms * 0.4 && depth > 1) break;
    let depthBest: Turn | null = null;
    let depthValue = -INF;
    for (const option of options) {
      const v = valueAt(option.done, seat, depth);
      if (Number.isNaN(v)) break;
      if (v > depthValue) {
        depthValue = v;
        depthBest = option.turn;
      }
    }
    if (stop || !depthBest) break;
    best = depthBest;
  }
  last.ms = performance.now() - started;
  return best;
}

// ---------------------------------------------------------------- strategy
export default function deep(params: Record<string, string> = {}): WallStrategy {
  const mine: Params = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS) as (keyof Params)[]) {
    if (params[key] !== undefined) mine[key] = Number(params[key]);
  }
  // evaluation parameters key the transposition table, so two settings in one process never share values
  const salt =
    Math.imul(Math.round(mine.gap * 1000) + 7, 0x2c1b3c6d) ^
    Math.imul(Math.round(mine.tempo * 1000) + 3, 0x297a2d39) ^
    Math.imul(mine.ev + 11, 0x1b873593) ^
    Math.imul(Math.round(mine.tie * 1000) + 5, 0x6b43a9b5) ^
    Math.imul(Math.round(mine.bv * 1000) + 9, 0x7feb352d) ^
    Math.imul(Math.round(mine.weak * 1000) + 13, 0x846ca68b);
  return {
    name: 'deep',
    decide(board: Board, { seat, random, memo, budgetMs }): Turn {
      P = mine;
      SALT = salt;
      if (!memo.deep) memo.deep = newTables();
      bind(memo.deep as Tables);
      if (board.seats === 3) memo.trio = true;
      TIE_TO_LEAD = board.seats === 2 && memo.trio === true;
      if (board.phase === SETUP) {
        if (mine.place === 1) return placeSearch(board, seat, Math.min(mine.ms, budgetMs * 0.9));
        const best = placements(board, seat)[0] as { cell: number };
        const kinds = setupKinds(board);
        return { place: best.cell, kind: kinds[Math.floor(random() * kinds.length)] as number };
      }
      const ms = Math.min(mine.ms, budgetMs * 0.92);
      if (board.seats === 3 && mine.trio === 1) return thinkMaxn(board, seat, ms);
      return think(board, seat, ms);
    },
  };
}

/** Internals for deep.scratch checks. */
export const internals = {
  load,
  gen,
  make,
  unmake,
  scan,
  evaluate,
  standing,
  MV,
  PTS,
  BIG,
  OWL,
  OWH,
  stm: (): number => STM,
  scans: (): number => scans,
  clear: (): void => {
    TK.fill(0);
    TD.fill(0);
    HIST.fill(0);
    KILL.fill(0);
  },
  hash: (): [number, number] => [H1, H2],
  setRoot: (r: number): void => {
    ROOT = r;
  },
  setParams: (next: Partial<Params>): void => {
    P = { ...DEFAULTS, ...next };
  },
};
