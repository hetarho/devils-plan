// The `race` evaluation: Wall Go is decided by who seals which areas, so a board is read area by area.
// - Sealed areas (only one seat's pawns) count exactly.
// - Inside every contested area, each cell goes to the seat whose pawn can stand on it in fewer of its own turns, with
//   real pawn moves (a square pawn 1 or 2 straight, a round pawn 1 or an L), pawns blocking, and the turn order
//   deciding equal counts.
// - The sealing race: for each seat, the walls still needed to cut its cells off from every rival pawn (a minimum edge
//   cut, unit capacities), against the turns a rival needs to walk into those cells.
// Everything here is read-only on the board and uses module scratch buffers (single-threaded, not re-entrant).
import { EDGE, NEIGHBOR, SQUARE, TOTAL, type Board } from '../core.ts';

const INF = 99;

// ---- move tables --------------------------------------------------------------------------------------------------
// MOVES[kind] holds, per cell, packed moves (to, first edge, second edge or -1, middle cell or -1) from START[kind].
function table(square: boolean): { start: Int16Array; moves: Int16Array } {
  const list: number[] = [];
  const start = new Int16Array(TOTAL + 1);
  for (let cell = 0; cell < TOTAL; cell += 1) {
    start[cell] = list.length / 4;
    for (let d = 0; d < 4; d += 1) {
      const one = NEIGHBOR[cell * 4 + d] as number;
      if (one < 0) continue;
      const e1 = EDGE[cell * 4 + d] as number;
      list.push(one, e1, -1, -1);
      const turns = square ? [d] : [(d + 1) % 4, (d + 3) % 4];
      for (const d2 of turns) {
        const two = NEIGHBOR[one * 4 + d2] as number;
        if (two < 0) continue;
        list.push(two, e1, EDGE[one * 4 + d2] as number, one);
      }
    }
  }
  start[TOTAL] = list.length / 4;
  return { start, moves: Int16Array.from(list) };
}
const TABLES = [table(true), table(false)]; // index by kind: SQUARE 0, CIRCLE 1

const queue = new Int8Array(TOTAL);

/** Evaluation switches for experiments: `step` reads plain walking steps (pawns ignored) instead of pawn turns. */
export const MODE = { step: false, lex: false, sep: false, cap: 12, exposed: false };
/** Lexicographic key: turns first, walking steps break equal turns. */
const LEX = 64;

function stepDistance(board: Board, sources: readonly number[], out: Int8Array): void {
  const { walls } = board;
  out.fill(INF);
  let head = 0;
  let tail = 0;
  for (const cell of sources) {
    if (out[cell] !== INF) continue;
    out[cell] = 0;
    queue[tail++] = cell;
  }
  while (head < tail) {
    const cell = queue[head++] as number;
    const next = (out[cell] as number) + 1;
    for (let d = 0; d < 4; d += 1) {
      const to = NEIGHBOR[cell * 4 + d] as number;
      if (to < 0 || out[to] !== INF || walls[EDGE[cell * 4 + d] as number] === 1) continue;
      out[to] = next;
      queue[tail++] = to;
    }
  }
}

/**
 * Turns a set of pawns of one kind needs to stand on each cell (0 on their own cells), crossing no wall and no
 * occupied cell. `out` is filled with INF where unreachable.
 */
export function turnDistance(board: Board, sources: readonly number[], kind: number, out: Int8Array): Int8Array {
  const { walls, occupied } = board;
  const { start, moves } = TABLES[kind === SQUARE ? 0 : 1] as { start: Int16Array; moves: Int16Array };
  out.fill(INF);
  let head = 0;
  let tail = 0;
  for (const cell of sources) {
    if (out[cell] !== INF) continue;
    out[cell] = 0;
    queue[tail++] = cell;
  }
  while (head < tail) {
    const cell = queue[head++] as number;
    const next = (out[cell] as number) + 1;
    const end = start[cell + 1] as number;
    for (let m = start[cell] as number; m < end; m += 1) {
      const at = m * 4;
      const to = moves[at] as number;
      if (out[to] !== INF || occupied[to] === 1 || walls[moves[at + 1] as number] === 1) continue;
      const e2 = moves[at + 2] as number;
      if (e2 >= 0 && (walls[e2] === 1 || occupied[moves[at + 3] as number] === 1)) continue;
      out[to] = next;
      queue[tail++] = to;
    }
  }
  return out;
}

// ---- areas ----------------------------------------------------------------------------------------------------------
const area = new Int8Array(TOTAL);
const areaSize: number[] = [];
const areaMask: number[] = [];

/** Splits the board into walled areas; fills `area`, `areaSize`, `areaMask` (bit per seat with a pawn inside). */
function areas(board: Board): number {
  const { walls } = board;
  area.fill(-1);
  areaSize.length = 0;
  areaMask.length = 0;
  for (let first = 0; first < TOTAL; first += 1) {
    if ((area[first] as number) >= 0) continue;
    const id = areaSize.length;
    let head = 0;
    let tail = 0;
    queue[tail++] = first;
    area[first] = id;
    while (head < tail) {
      const cell = queue[head++] as number;
      for (let d = 0; d < 4; d += 1) {
        const to = NEIGHBOR[cell * 4 + d] as number;
        if (to < 0 || (area[to] as number) >= 0 || walls[EDGE[cell * 4 + d] as number] === 1) continue;
        area[to] = id;
        queue[tail++] = to;
      }
    }
    areaSize.push(tail);
    areaMask.push(0);
  }
  for (let pawn = 0; pawn < board.cell.length; pawn += 1) {
    const id = area[board.cell[pawn] as number] as number;
    areaMask[id] = (areaMask[id] as number) | (1 << (board.owner[pawn] as number));
  }
  return areaSize.length;
}

// ---- minimum edge cut ---------------------------------------------------------------------------------------------
// Unit-capacity max flow on the open edges, from a source cell set to a sink cell set. Flow per directed edge
// (cell*4+d) in `flow`; the answer is capped at `cap` (enough to tell "small" cuts apart).
const flow = new Int8Array(TOTAL * 4);
const prev = new Int16Array(TOTAL);
const seen = new Int32Array(TOTAL);
let stamp = 0;
const sources = new Int8Array(TOTAL);

function minCut(board: Board, source: Uint8Array, sink: Uint8Array, cap: number): number {
  const { walls } = board;
  flow.fill(0);
  let count = 0;
  for (let cell = 0; cell < TOTAL; cell += 1) if (source[cell] === 1) sources[count++] = cell;
  let total = 0;
  while (total < cap) {
    // BFS in the residual graph from all sources
    stamp += 1;
    let head = 0;
    let tail = 0;
    for (let k = 0; k < count; k += 1) {
      const cell = sources[k] as number;
      seen[cell] = stamp;
      prev[cell] = -1;
      queue[tail++] = cell;
    }
    let hit = -1;
    while (head < tail && hit < 0) {
      const cell = queue[head++] as number;
      const base = cell * 4;
      for (let d = 0; d < 4; d += 1) {
        const to = NEIGHBOR[base + d] as number;
        if (to < 0 || seen[to] === stamp || (flow[base + d] as number) >= 1 || walls[EDGE[base + d] as number] === 1)
          continue;
        seen[to] = stamp;
        prev[to] = base + d;
        if (sink[to] === 1) {
          hit = to;
          break;
        }
        queue[tail++] = to;
      }
    }
    if (hit < 0) break;
    // augment
    let at = hit;
    while ((prev[at] as number) >= 0) {
      const arc = prev[at] as number;
      flow[arc] = (flow[arc] as number) + 1;
      const back = at * 4 + (((arc & 3) + 2) & 3);
      flow[back] = (flow[back] as number) - 1;
      at = arc >> 2;
    }
    total += 1;
  }
  return total;
}

// ---- features -------------------------------------------------------------------------------------------------------
export const FEATURES = [
  'sealed', // sealed cells, mine less the best rival's
  'strict', // contested cells I reach in strictly fewer turns, less the rival's
  'tie', // contested cells reached in equal turns, signed toward the seat that moves first among the tied
  'safe', // contested cells I reach at least two turns ahead, less the rival's
  'gaps', // open edges from my strict cells to cells not mine, less the rival's
  'mobility', // legal destinations, mine less the rival's
  'stuck', // my pawns with no move, less the rival's
  'cutLeft', // walls still needed to cut my strict cells off from rival pawns, less the rival's
  'raceWon', // strict cells of mine whose cut I can finish before a rival walks in, less the rival's
  'contested', // cells in contested areas (scaling term, same for both)
] as const;
export type FeatureName = (typeof FEATURES)[number];
export const NF = FEATURES.length;

const dist = Array.from({ length: 3 }, () => new Int16Array(TOTAL));
const turnsOf = new Int8Array(TOTAL);
const scratch = new Int8Array(TOTAL);
const steps = new Int8Array(TOTAL);
const srcSet = new Uint8Array(TOTAL);
const sinkSet = new Uint8Array(TOTAL);
const owner = new Int8Array(TOTAL);
const exposedArea = new Uint8Array(TOTAL);
const sq: number[][] = [[], [], []];
const rd: number[][] = [[], [], []];

export interface Reading {
  /** True when no rivals share a live area (the board is over). */
  over: boolean;
  /** Sealed cells and largest sealed area per seat (exact when `over`). */
  points: number[];
  biggest: number[];
}

const lastPoints = [0, 0, 0];
const lastBiggest = [0, 0, 0];

/** Per-seat raw quantities, filled by `measure`. */
export const RAW = {
  sealed: [0, 0, 0],
  strict: [0, 0, 0],
  tieFirst: [0, 0, 0],
  safe: [0, 0, 0],
  gaps: [0, 0, 0],
  mobility: [0, 0, 0],
  stuck: [0, 0, 0],
  cutLeft: [0, 0, 0],
  raceWon: [0, 0, 0],
  /** Walls that would still separate each seat's pawns from every rival pawn (only with MODE.sep). */
  sep: [0, 0, 0],
  /** Sealed cells in areas a rival still holding its break can enter with one move. */
  exposed: [0, 0, 0],
  contested: 0,
  over: false,
};

/** Fills RAW for every seat. `mover` is the seat to move next. `cuts` enables the min-cut terms. */
export function measure(board: Board, mover: number, cuts: boolean): typeof RAW {
  const n = board.seats;
  const count = areas(board);
  for (let s = 0; s < 3; s += 1) {
    RAW.sealed[s] = 0;
    RAW.strict[s] = 0;
    RAW.tieFirst[s] = 0;
    RAW.safe[s] = 0;
    RAW.gaps[s] = 0;
    RAW.mobility[s] = 0;
    RAW.stuck[s] = 0;
    RAW.cutLeft[s] = 0;
    RAW.raceWon[s] = 0;
    RAW.sep[s] = 0;
    RAW.exposed[s] = 0;
    lastPoints[s] = 0;
    lastBiggest[s] = 0;
  }
  let live = false; // some area holds two seats
  for (let id = 0; id < count; id += 1) {
    const mask = areaMask[id] as number;
    if (mask === 0) continue;
    if ((mask & (mask - 1)) !== 0) {
      live = true;
      continue;
    }
    const seat = 31 - Math.clz32(mask);
    const size = areaSize[id] as number;
    RAW.sealed[seat] = (RAW.sealed[seat] as number) + size;
    lastPoints[seat] = (lastPoints[seat] as number) + size;
    if (size > (lastBiggest[seat] as number)) lastBiggest[seat] = size;
  }
  RAW.contested = 0;
  // turn distances per seat
  for (let s = 0; s < n; s += 1) {
    (sq[s] as number[]).length = 0;
    (rd[s] as number[]).length = 0;
  }
  for (let pawn = 0; pawn < board.cell.length; pawn += 1) {
    const s = board.owner[pawn] as number;
    ((board.kind[pawn] === SQUARE ? sq : rd)[s] as number[]).push(board.cell[pawn] as number);
  }
  for (let s = 0; s < n; s += 1) {
    const out = dist[s] as Int16Array;
    let mob = 0;
    if (MODE.step) {
      stepDistance(board, [...(sq[s] as number[]), ...(rd[s] as number[])], steps);
      for (let c = 0; c < TOTAL; c += 1) {
        out[c] = steps[c] as number;
        if (steps[c] === 1) mob += 1;
      }
    } else {
      turnDistance(board, sq[s] as number[], SQUARE, turnsOf);
      turnDistance(board, rd[s] as number[], 1, scratch);
      for (let c = 0; c < TOTAL; c += 1) if ((scratch[c] as number) < (turnsOf[c] as number)) turnsOf[c] = scratch[c] as number;
      if (MODE.lex) stepDistance(board, [...(sq[s] as number[]), ...(rd[s] as number[])], steps);
      for (let c = 0; c < TOTAL; c += 1) {
        const t = turnsOf[c] as number;
        if (t === 1) mob += 1;
        out[c] = t >= INF ? INF * LEX : MODE.lex ? t * LEX + (steps[c] as number) : t;
      }
    }
    // mobility: cells one move away
    RAW.mobility[s] = mob;
  }
  for (let pawn = 0; pawn < board.cell.length; pawn += 1) {
    const s = board.owner[pawn] as number;
    const cell = board.cell[pawn] as number;
    let moves = 0;
    for (let d = 0; d < 4; d += 1) {
      const to = NEIGHBOR[cell * 4 + d] as number;
      if (to >= 0 && board.occupied[to] !== 1 && board.walls[EDGE[cell * 4 + d] as number] !== 1) moves += 1;
    }
    if (moves === 0) RAW.stuck[s] = (RAW.stuck[s] as number) + 1;
  }
  if (live) {
    // the core's rule: the board goes on only while a pawn in a shared area can move (a seat with its break may
    // cross one wall); a pawn moves at all exactly when it can take one step
    live = false;
    for (let pawn = 0; pawn < board.cell.length && !live; pawn += 1) {
      const cell = board.cell[pawn] as number;
      const mask = areaMask[area[cell] as number] as number;
      if ((mask & (mask - 1)) === 0) continue;
      const brk = board.breaker[board.owner[pawn] as number] === true;
      for (let d = 0; d < 4; d += 1) {
        const to = NEIGHBOR[cell * 4 + d] as number;
        if (to < 0 || board.occupied[to] === 1) continue;
        if (brk || board.walls[EDGE[cell * 4 + d] as number] !== 1) {
          live = true;
          break;
        }
      }
    }
  }
  // sealed areas a rival with its break can still walk into (one move crossing one wall)
  if (MODE.exposed && (board.breaker[0] === true || board.breaker[1] === true || board.breaker[2] === true)) {
    exposedArea.fill(0);
    for (let pawn = 0; pawn < board.cell.length; pawn += 1) {
      const r = board.owner[pawn] as number;
      if (board.breaker[r] !== true) continue;
      const from = board.cell[pawn] as number;
      const { start, moves } = TABLES[board.kind[pawn] === SQUARE ? 0 : 1] as { start: Int16Array; moves: Int16Array };
      const end = start[from + 1] as number;
      for (let m = start[from] as number; m < end; m += 1) {
        const at = m * 4;
        const to = moves[at] as number;
        if (board.occupied[to] === 1) continue;
        const e2 = moves[at + 2] as number;
        const w1 = board.walls[moves[at + 1] as number] === 1;
        const w2 = e2 >= 0 && board.walls[e2] === 1;
        if (w1 === w2) continue; // no wall crossed, or two
        if (e2 >= 0 && board.occupied[moves[at + 3] as number] === 1) continue;
        const id = area[to] as number;
        const mask = areaMask[id] as number;
        if (mask === 0 || (mask & (mask - 1)) !== 0 || (mask & (1 << r)) !== 0) continue;
        exposedArea[id] = 1;
      }
    }
    for (let id = 0; id < count; id += 1) {
      if (exposedArea[id] !== 1) continue;
      const seat = 31 - Math.clz32(areaMask[id] as number);
      RAW.exposed[seat] = (RAW.exposed[seat] as number) + (areaSize[id] as number);
    }
  }
  if (!live) {
    RAW.over = true;
    return RAW;
  }
  RAW.over = false;
  // ownership of contested cells
  owner.fill(-1);
  for (let c = 0; c < TOTAL; c += 1) {
    const mask = areaMask[area[c] as number] as number;
    if ((mask & (mask - 1)) === 0) continue;
    RAW.contested += 1;
    let best = INF * LEX;
    let who = -1;
    let second = INF * LEX;
    let tied = false;
    for (let s = 0; s < n; s += 1) {
      const t = (dist[s] as Int16Array)[c] as number;
      if (t < best) {
        second = best;
        best = t;
        who = s;
        tied = false;
      } else if (t === best) {
        tied = true;
        second = t;
      } else if (t < second) second = t;
    }
    if (best >= INF * LEX || (best >= INF && !MODE.lex)) continue;
    if (tied) {
      // the first of the tied seats in turn order from the mover
      for (let k = 0; k < n; k += 1) {
        const s = (mover + k) % n;
        if (((dist[s] as Int16Array)[c] as number) === best) {
          RAW.tieFirst[s] = (RAW.tieFirst[s] as number) + 1;
          break;
        }
      }
      continue;
    }
    owner[c] = who;
    RAW.strict[who] = (RAW.strict[who] as number) + 1;
    if (second - best >= (MODE.lex ? 2 * LEX : 2)) RAW.safe[who] = (RAW.safe[who] as number) + 1;
  }
  // open edges from strict cells to cells not the same seat's
  for (let c = 0; c < TOTAL; c += 1) {
    const s = owner[c] as number;
    for (let d = 0; d < 2; d += 1) {
      // east and south only: every edge once
      const to = NEIGHBOR[c * 4 + d] as number;
      if (to < 0 || board.walls[EDGE[c * 4 + d] as number] === 1) continue;
      const t = owner[to] as number;
      if (t === s) continue;
      if (s >= 0) RAW.gaps[s] = (RAW.gaps[s] as number) + 1;
      if (t >= 0) RAW.gaps[t] = (RAW.gaps[t] as number) + 1;
    }
  }
  if (cuts) {
    // the sealing race per seat: walls to cut my strict cells from every rival pawn; turns before a rival enters them
    for (let s = 0; s < n; s += 1) {
      srcSet.fill(0);
      sinkSet.fill(0);
      let any = false;
      for (let c = 0; c < TOTAL; c += 1) {
        if (owner[c] === s) {
          srcSet[c] = 1;
          any = true;
        }
      }
      if (!any) continue;
      for (let pawn = 0; pawn < board.cell.length; pawn += 1) {
        if (board.owner[pawn] !== s) sinkSet[board.cell[pawn] as number] = 1;
      }
      const need = minCut(board, srcSet, sinkSet, MODE.cap);
      RAW.cutLeft[s] = need;
      if (MODE.sep) {
        srcSet.fill(0);
        for (let pawn = 0; pawn < board.cell.length; pawn += 1) {
          if (board.owner[pawn] === s) srcSet[board.cell[pawn] as number] = 1;
        }
        RAW.sep[s] = minCut(board, srcSet, sinkSet, 16);
      }
    }
  }
  return RAW;
}

/** Feature vector for `seat` against the strongest rival (by strict + sealed). */
export function features(board: Board, seat: number, mover: number, out: Float64Array, cuts = true): Float64Array {
  const raw = measure(board, mover, cuts);
  const n = board.seats;
  let rival = -1;
  let rivalScore = -Infinity;
  for (let s = 0; s < n; s += 1) {
    if (s === seat) continue;
    const score = (raw.sealed[s] as number) + (raw.strict[s] as number);
    if (score > rivalScore) {
      rivalScore = score;
      rival = s;
    }
  }
  const diff = (a: number[]): number => (a[seat] as number) - (a[rival] as number);
  out[0] = diff(raw.sealed);
  out[1] = diff(raw.strict);
  out[2] = diff(raw.tieFirst);
  out[3] = diff(raw.safe);
  out[4] = diff(raw.gaps);
  out[5] = diff(raw.mobility);
  out[6] = diff(raw.stuck);
  out[7] = diff(raw.cutLeft);
  out[8] = diff(raw.raceWon);
  out[9] = raw.contested;
  return out;
}

export const lastSealed = (): { points: number[]; biggest: number[] } => ({ points: lastPoints, biggest: lastBiggest });
