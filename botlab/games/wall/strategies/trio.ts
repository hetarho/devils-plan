// trio: a three-player specialist. On the three-seat first board only first place is safe; second and third both go to
// a one-on-one. It reads its own candidate turns a full round ahead (and deeper, best first, while time allows),
// predicting each rival's reply with an exact fast replica of the expert, and scores what it gets back by its chance
// to survive: 1 for an ended board it wins, the duel's chance for second or third, a logistic of its lead otherwise.
import { SETUP, setupKinds, type Board, type Turn } from '../core.ts';
import { expertTurn, placements } from '../expert.ts';
import type { WallStrategy } from '../lab.ts';
import {
  BIGGEST,
  COUNTS,
  POINTS,
  apply,
  copyPos,
  expertMoveFast,
  newList,
  outlookFast,
  prospectsFast,
  searchFast,
  seatCanMove,
  terrInfl,
  terrInflBits,
  type FastRanked,
  toPos,
  turnOf,
  type Pos,
} from './trio.fast.ts';

interface Params {
  /** candidate turns at the root */
  width: number;
  /** candidate turns when a deeper node is opened */
  width2: number;
  /** open deeper nodes best first while time allows (0 = root only) */
  deep: number;
  /** soft time budget for one first-board decision (ms) */
  budget: number;
  /** never start work that would likely end past this (ms) */
  cap: number;
  /** survival value of finishing second / third on the first board (the duel's win chance as leader / follower) */
  d2: number;
  d3: number;
  /** lead units per logistic unit when turning a live lead into a chance of finishing first */
  temp: number;
  temp2: number;
  /** read duel boards the same way (0 = play the expert's move there) */
  duel: number;
  /** keep a per-decision log in memo.log (analysis only) */
  log: number;
  /** experiment: never break a wall */
  nobreak: number;
  /** weight of the runner-up reply for a rival the replica keeps missing */
  altw: number;
  /** target mean ms per decision over a match (0 = fixed budget) and the most one decision may plan for */
  mean: number;
  maxb: number;
}

const DEFAULTS: Params = { width: 10, width2: 4, deep: 1, budget: 75, cap: 200, d2: 0.5, d3: 0.5, temp: 4, temp2: 4, duel: 1, log: 0, mean: 85, maxb: 150, altw: 0.5, nobreak: 0 };

const myList = newList();
const leafList = newList();

// ---- position hashing for the rival-prediction cache ----
let zs = 0x9e3779b9;
const zr = (): number => {
  zs ^= zs << 13;
  zs >>>= 0;
  zs ^= zs >>> 17;
  zs ^= zs << 5;
  zs >>>= 0;
  return zs;
};
const ZW = Array.from({ length: 98 }, () => [zr(), zr()] as const);
const ZP = Array.from({ length: 8 * 49 }, () => [zr(), zr()] as const);
const ZB = Array.from({ length: 4 }, () => [zr(), zr()] as const);
const ZM = Array.from({ length: 4 }, () => [zr(), zr()] as const);
function hashOf(p: Pos, mover: number): number {
  let a = (ZM[mover] as readonly [number, number])[0];
  let b = (ZM[mover] as readonly [number, number])[1];
  for (let e = 0; e < 98; e += 1) {
    if (p.walls[e] === 1) {
      const z = ZW[e] as readonly [number, number];
      a ^= z[0];
      b ^= z[1];
    }
  }
  for (let pawn = 0; pawn < p.pawns; pawn += 1) {
    const z = ZP[pawn * 49 + (p.cell[pawn] as number)] as readonly [number, number];
    a ^= z[0];
    b ^= z[1];
  }
  for (let s = 0; s < p.seats; s += 1) {
    if (p.breaker[s] === 1) {
      const z = ZB[s] as readonly [number, number];
      a ^= z[0];
      b ^= z[1];
    }
  }
  return (a >>> 0) * 2097152 + ((b >>> 0) & 0x1fffff);
}

/** Rank of `seat` on an ended board (after terrInfl): points, then biggest area, then lead (lower first). */
function rankOf(p: Pos, lead: readonly number[], seat: number): number {
  let rank = 0;
  for (let other = 0; other < p.seats; other += 1) {
    if (other === seat) continue;
    const dp = (POINTS[other] as number) - (POINTS[seat] as number);
    const db = (BIGGEST[other] as number) - (BIGGEST[seat] as number);
    if (dp > 0 || (dp === 0 && (db > 0 || (db === 0 && (lead[other] as number) < (lead[seat] as number))))) rank += 1;
  }
  return rank;
}

/** Next seat to move after `seat` moved, or -1 when the board is over. */
function nextMover(p: Pos, seat: number, contested: boolean): number {
  if (!contested) return -1;
  for (let step = 1; step <= p.seats; step += 1) {
    const s = (seat + step) % p.seats;
    if (seatCanMove(p, s)) return s;
  }
  return -1;
}

function playReal(p: Pos, seat: number, from: number, to: number, brk: number, wall: number): void {
  apply(p, from, to, brk, wall);
  if (brk >= 0) p.breaker[seat] = 0;
}

const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

interface Node {
  /** position with me to move (live) or the ended board, along the most likely replies */
  p: Pos;
  value: number;
  done: boolean;
  /** children once opened */
  kids: Kid[] | null;
  /** the value mixes alternative replies of a rival the replica does not predict well: not opened deeper */
  mixed?: boolean;
  /** predicted replies along the way: seat, from, to, wall */
  line?: number[];
}
interface Kid {
  from: number;
  to: number;
  brk: number;
  wall: number;
  node: Node;
}

interface Memo {
  cache?: Map<number, number[]>;
  expect?: { seats: number; built: number; line: number[] };
  hit?: number[];
  miss?: number[];
  accSeats?: number;
  own?: boolean;
  trio?: boolean;
  spent?: number;
  count?: number;
  log?: { c: number[]; pt: number[]; br: number; s: number; b: number; v: number; k: number; o: number; r: number; ms: number }[];
  stats?: { decisions: number; ms: number; kids: number; opened: number };
}

function make(params: Record<string, string> = {}): WallStrategy {
  const P: Params = { ...DEFAULTS };
  for (const [k, v] of Object.entries(params)) if (k in P) (P as unknown as Record<string, number>)[k] = Number(v);

  // on a duel board: 1 won, 0 lost; a tie is a draw in a two-player game and goes to the leader in a trio's duel
  let trioGame = false;
  const valueDone = (p: Pos, lead: readonly number[], me: number): number => {
    if (p.seats === 2) {
      const other = 1 - me;
      if (!trioGame && POINTS[other] === POINTS[me] && BIGGEST[other] === BIGGEST[me]) return 0.5;
      return rankOf(p, lead, me) === 0 ? 1 : 0;
    }
    const r = rankOf(p, lead, me);
    return r === 0 ? 1 : r === 1 ? P.d2 : P.d3;
  };

  /** Value of a live position where `me` is to move: my best one-turn reading, as a survival chance. */
  const valueLive = (p: Pos, me: number): number => {
    const k = prospectsFast(p, me, true, leafList, 1);
    const v = k ? (leafList.value[leafList.order[0] as number] as number) : outlookFast(p, me, -1, true);
    if (p.seats === 2) return sigmoid(v / P.temp2);
    const mid = (P.d2 + P.d3) / 2;
    return mid + (1 - mid) * sigmoid(v / P.temp);
  };

  const encode = (r: { from: number; to: number; brk: number; wall: number }): number => ((r.from * 49 + r.to) * 99 + (r.brk + 1)) * 98 + r.wall;
  /** The expert's reply and its runner-up, cached by position. */
  const predict = (cache: Map<number, number[]>, p: Pos, seat: number): number[] => {
    const key = hashOf(p, seat);
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const ranked = searchFast(p, seat);
    const codes: number[] = [];
    if (ranked.length) {
      let best = -Infinity;
      for (const entry of ranked) best = Math.max(best, entry.value);
      const pick = ranked.findIndex((entry) => entry.value >= best);
      codes.push(encode(ranked[pick] as FastRanked));
      let alt = -1;
      for (let i = 0; i < ranked.length; i += 1) {
        if (i !== pick && (alt < 0 || (ranked[i] as FastRanked).value > (ranked[alt] as FastRanked).value)) alt = i;
      }
      if (alt >= 0) codes.push(encode(ranked[alt] as FastRanked));
    }
    if (cache.size > 60000) cache.clear();
    cache.set(key, codes);
    return codes;
  };
  let DF = 0;
  let DT = 0;
  let DB = 0;
  let DW = 0;
  const decode = (code: number): void => {
    DW = code % 98;
    let rest = (code - DW) / 98;
    DB = (rest % 99) - 1;
    rest = (rest - (DB + 1)) / 99;
    DT = rest % 49;
    DF = (rest - DT) / 49;
  };

  // rivals whose replies the replica keeps missing are read as a blend of the expert's two best replies
  let robust: boolean[] = [];
  let primaryDone = false;
  let mixed = false;
  /** Plays predicted replies from p (mutated) after `mover` moved, until my turn or the end; returns the value. */
  const roll = (cache: Map<number, number[]>, p: Pos, lead: readonly number[], me: number, mover: number, line: number[] | null, primary: boolean): number => {
    for (let guard = 0; guard < 4; guard += 1) {
      const contested = terrInflBits(p);
      const next = nextMover(p, mover, contested);
      if (next < 0) {
        terrInflBits(p);
        if (primary) primaryDone = true;
        return valueDone(p, lead, me);
      }
      if (next === me) break;
      const codes = predict(cache, p, next);
      if (!codes.length) break;
      if (robust[next] === true && codes.length > 1) {
        mixed = true;
        const q = copyPos(p);
        decode(codes[1] as number);
        playReal(q, next, DF, DT, DB, DW);
        const alt = roll(cache, q, lead, me, next, null, false);
        decode(codes[0] as number);
        playReal(p, next, DF, DT, DB, DW);
        line?.push(next, DF, DT, DW);
        const main = roll(cache, p, lead, me, next, line, primary);
        return (1 - P.altw) * main + P.altw * alt;
      }
      decode(codes[0] as number);
      playReal(p, next, DF, DT, DB, DW);
      line?.push(next, DF, DT, DW);
      mover = next;
    }
    if (primary) primaryDone = false;
    return valueLive(p, me);
  };

  /** My turn, then rivals' predicted replies until it is my turn again or the board ends. */
  const child = (cache: Map<number, number[]>, base: Pos, lead: readonly number[], me: number, from: number, to: number, brk: number, wall: number): Node => {
    const p = copyPos(base);
    playReal(p, me, from, to, brk, wall);
    const line: number[] = [];
    primaryDone = false;
    mixed = false;
    const value = roll(cache, p, lead, me, me, line, true);
    return { p, value, done: primaryDone, kids: null, mixed, line };
  };

  const open = (cache: Map<number, number[]>, node: Node, lead: readonly number[], me: number, width: number, deadline: number, started: number, cap: number): boolean => {
    const k0 = prospectsFast(node.p, me, true, myList, P.nobreak > 0 ? 400 : width);
    const cands: number[] = [];
    let k = 0;
    for (let r = 0; r < k0 && k < width; r += 1) {
      const i = myList.order[r] as number;
      if (P.nobreak > 0 && (myList.t[i * 4 + 2] as number) >= 0) continue;
      k += 1;
      cands.push(myList.t[i * 4] as number, myList.t[i * 4 + 1] as number, myList.t[i * 4 + 2] as number, myList.t[i * 4 + 3] as number);
    }
    const kids: Kid[] = [];
    let slowest = 0;
    for (let r = 0; r < k; r += 1) {
      const now = performance.now();
      if (kids.length >= 1 && (now - started > deadline || now - started + slowest * 1.5 > cap)) break;
      const [from, to, brk, wall] = [cands[r * 4] as number, cands[r * 4 + 1] as number, cands[r * 4 + 2] as number, cands[r * 4 + 3] as number];
      kids.push({ from, to, brk, wall, node: child(cache, node.p, lead, me, from, to, brk, wall) });
      slowest = Math.max(slowest, performance.now() - now);
    }
    if (!kids.length) return false;
    node.kids = kids;
    let best = -Infinity;
    for (const kid of kids) best = Math.max(best, kid.node.value);
    node.value = best;
    return true;
  };

  /** Re-derives values bottom up along the tree. */
  const backup = (node: Node): number => {
    if (!node.kids) return node.value;
    let best = -Infinity;
    for (const kid of node.kids) best = Math.max(best, backup(kid.node));
    node.value = best;
    return best;
  };

  const firstBoard = (board: Board, me: number, memo: Memo, budget: number): Turn => {
    const started = performance.now();
    const cap = Math.min(P.cap, budget + 50);
    const cache = (memo.cache ??= new Map<number, number[]>());
    const root: Node = { p: toPos(board), value: 0, done: false, kids: null };
    if (!open(cache, root, board.lead, me, P.width, budget, started, cap) || !root.kids) return expertTurn(board);
    let opened = 0;
    if (P.deep > 0) {
      // best first: follow the best child down to a node not yet opened, open it, back the values up
      let perKid = (performance.now() - started) / root.kids.length;
      for (let step = 0; step < 50; step += 1) {
        const elapsed = performance.now() - started;
        if (elapsed + perKid * Math.min(P.width2, 2) > budget) break;
        let node = root;
        while (node.kids) {
          let pick: Node | null = null;
          for (const kid of node.kids) if (!kid.node.done && !kid.node.mixed && (!pick || kid.node.value > pick.value)) pick = kid.node;
          if (!pick) break;
          node = pick;
        }
        if (node.kids || node.done || node.mixed || node === root) break;
        const t0 = performance.now();
        if (!open(cache, node, board.lead, me, P.width2, budget, started, cap)) break;
        opened += 1;
        perKid = Math.max(perKid * 0.5, (performance.now() - t0) / (node.kids?.length ?? 1));
        backup(root);
      }
    }
    let best: Kid | null = null;
    for (const kid of root.kids) if (!best || kid.node.value > best.node.value + 1e-12) best = kid;
    if (P.log > 0 && best) {
      terrInfl(root.p);
      (memo.log ??= []).push({ c: Array.from(COUNTS.slice(0, board.seats)), pt: Array.from(POINTS.slice(0, board.seats)), br: best.brk >= 0 ? 1 : 0, s: board.seats, b: board.built, v: Number(best.node.value.toFixed(3)), k: root.kids.length, o: opened, r: root.kids.indexOf(best), ms: Math.round(performance.now() - started) });
    }
    if (best && !best.node.done && best.node.line) {
      memo.expect = { seats: board.seats, built: board.built + 1 + best.node.line.length / 4, line: best.node.line };
    } else memo.expect = undefined;
    return best ? turnOf(best) : expertTurn(board);
  };

  /** Scores the replies predicted last turn against the board now, and marks rivals the replica keeps missing. */
  const track = (board: Board, memo: Memo): void => {
    if (memo.accSeats !== board.seats) {
      memo.accSeats = board.seats;
      memo.hit = Array<number>(board.seats).fill(0);
      memo.miss = Array<number>(board.seats).fill(0);
      memo.expect = undefined;
    }
    const hit = memo.hit as number[];
    const miss = memo.miss as number[];
    const e = memo.expect;
    if (e && e.seats === board.seats && e.built === board.built) {
      for (let i = 0; i < e.line.length; i += 4) {
        const seat = e.line[i] as number;
        const to = e.line[i + 2] as number;
        const wall = e.line[i + 3] as number;
        const pawn = board.cell.indexOf(to);
        const ok = pawn >= 0 && board.owner[pawn] === seat && board.walls[wall] === 1;
        if (ok) hit[seat] = (hit[seat] as number) + 1;
        else {
          miss[seat] = (miss[seat] as number) + 1;
          break;
        }
      }
    }
    memo.expect = undefined;
    robust = hit.map((h, seat) => (miss[seat] as number) >= 2 && h < 3 * (miss[seat] as number));
  };

  return {
    name: 'trio',
    decide(board: Board, { seat, random, memo }): Turn {
      const m = memo as Memo;
      const started = performance.now();
      const turn = decideInner(board, seat, random, m);
      m.spent = (m.spent ?? 0) + (performance.now() - started);
      m.count = (m.count ?? 0) + 1;
      return turn;
    },
  };

  function decideInner(board: Board, seat: number, random: () => number, m: Memo): Turn {
    {
      if (board.seats === 3) m.trio = true;
      trioGame = m.trio === true;
      if (board.phase === SETUP) {
        if (board.seats === 3) m.own = true;
        const kinds = setupKinds(board);
        const best = placements(board, seat)[0] as { cell: number };
        return { place: best.cell, kind: kinds[Math.floor(random() * kinds.length)] as number };
      }
      track(board, m);
      // time bank: aim at P.mean ms a decision over the match; unused time carries over
      const bank = P.mean * (m.count ?? 0) - (m.spent ?? 0);
      const budget = P.mean > 0 ? Math.min(P.maxb, Math.max(P.mean * 0.6, P.mean + bank)) : P.budget;
      if (board.seats === 3 || P.duel > 0) return firstBoard(board, seat, m, budget);
      const fast = expertMoveFast(toPos(board), seat);
      return fast ? turnOf(fast) : expertTurn(board, random);
    }
  }
}

export default make;
