/* eslint-disable @typescript-eslint/non-nullable-type-assertion-style -- hot-path typed-array reads keep the lab's `as number` casts (T275); the repository bars `!` */
// The `expert` move search of Wall Go (GAMES-14): a PUCT tree search over whole turns (a move with its wall) that
// stops after a fixed work of child evaluations. It is a line-for-line port of the measured lab search
// `mcts?work=60000&reuse=0&bk=10` (botlab/games/wall/strategies/mcts.ts); one changed tie or float path changes the
// move, so keep the Float32/Float64 choices and the order of every sum.
//
// Every node, when first reached, scores all its children with the one-turn reading of position.ts and keeps them
// sorted, best first; the scores give the priors, the first value of an unvisited child and the leaf value (the best
// child's score). Unvisited children open in prior order, so the tree widens progressively. Values are win chances
// per seat: two seats squash the territory lead with a sigmoid, three or four seats take a softmax over seats (only
// first place counts there, and a seat still holding its break counts it as `breakKeep` cells), and every node
// maximises its own seat's value. A child's value mixes its mean with the tree's minimax of static values below it.
// The lab measured two and three seats; the fourth classic seat (T310) is one more slot of the same value.
//
// The search is pure: each call builds its own tree and work counter, nothing carries over between calls and nothing
// is drawn at random (ARCH-7).
import type { Move, WallSeat, WallState } from '../boundary.ts';
import {
  CNT,
  MAX_SEATS,
  advance,
  copyPos,
  edgeName,
  fromState,
  genTurns,
  make,
  newPos,
  playingIds,
  resultValues,
  turnBreak,
  turnFrom,
  turnTo,
  turnWall,
  unmake,
  type Pos,
} from './position.ts';

/** The measured `expert` search (GAMES-14): the lab's defaults with `work=60000`, `reuse=0`, `bk=10`. */
export const SEARCH_CONFIG = {
  /** Child evaluations after which the search stops. */
  work: 60000,
  /** Cells of value for a seat still holding its break, on three or four playing seats. */
  breakKeep: 10,
  /** PUCT exploration. */
  c: 1.0,
  /** Cells of lead for one logit of win chance. */
  temp: 4,
  /** Prior sharpness: logits per unit of win chance. */
  prior: 12,
  /** First-play value reduction for unvisited children. */
  fpu: 0,
  /** Weight of the tree's minimax of static values in a child's value. */
  alpha: 0.7,
} as const;

/** One root move of the search: the move, the wall built with it, and its visits and mean value for the mover. */
export interface SearchRoot {
  move: Move;
  edge: string;
  visits: number;
  mean: number;
}

const SM = MAX_SEATS; // value stride: one slot per seat on every board
const MAX_TURNS = 1024;
const MAX_DEPTH = 512;

/** A search tree in flat arrays. Child entries of a node are contiguous, best static value first. */
class Tree {
  cap = 0;
  turn = new Int32Array(0);
  prior = new Float32Array(0);
  /** The child's static value per seat. */
  vals = new Float32Array(0);
  cn = new Int32Array(0);
  cw = new Float32Array(0);
  kid = new Int32Array(0);
  used = 0;
  ncap = 0;
  mover = new Int8Array(0);
  first = new Int32Array(0);
  count = new Int32Array(0);
  visits = new Int32Array(0);
  term = new Uint8Array(0);
  /** Terminal values, or the minimax of static values below the node. */
  mm = new Float32Array(0);
  nodes = 0;
  constructor(cap: number, ncap: number) {
    this.growEntries(cap);
    this.growNodes(ncap);
  }
  growEntries(cap: number): void {
    const grow = <T extends Int32Array | Float32Array>(
      old: T,
      create: (n: number) => T,
      stride = 1,
    ): T => {
      const next = create(cap * stride);
      next.set(old.subarray(0, this.used * stride));
      return next;
    };
    this.turn = grow(this.turn, (n) => new Int32Array(n));
    this.prior = grow(this.prior, (n) => new Float32Array(n));
    this.vals = grow(this.vals, (n) => new Float32Array(n), SM);
    this.cn = grow(this.cn, (n) => new Int32Array(n));
    this.cw = grow(this.cw, (n) => new Float32Array(n));
    this.kid = grow(this.kid, (n) => new Int32Array(n));
    this.cap = cap;
  }
  growNodes(ncap: number): void {
    const m = new Int8Array(ncap);
    m.set(this.mover.subarray(0, this.nodes));
    this.mover = m;
    const f = new Int32Array(ncap);
    f.set(this.first.subarray(0, this.nodes));
    this.first = f;
    const c = new Int32Array(ncap);
    c.set(this.count.subarray(0, this.nodes));
    this.count = c;
    const v = new Int32Array(ncap);
    v.set(this.visits.subarray(0, this.nodes));
    this.visits = v;
    const t = new Uint8Array(ncap);
    t.set(this.term.subarray(0, this.nodes));
    this.term = t;
    const mm = new Float32Array(ncap * SM);
    mm.set(this.mm.subarray(0, this.nodes * SM));
    this.mm = mm;
    this.ncap = ncap;
  }
  node(mover: number): number {
    if (this.nodes >= this.ncap) this.growNodes(this.ncap * 2);
    const id = this.nodes;
    this.nodes += 1;
    this.mover[id] = mover;
    this.first[id] = 0;
    this.count[id] = 0;
    this.visits[id] = 0;
    this.term[id] = 0;
    return id;
  }
}

/** Everything one search call writes: its tree, its work counter and its scratch buffers. */
class Search {
  tree = new Tree(1 << 18, 1 << 15);
  /** Child evaluations done so far: the unit of work the budget counts. */
  evals = 0;
  buf = new Int32Array(MAX_TURNS);
  tmpV = new Float32Array(MAX_TURNS * SM);
  order = new Int32Array(MAX_TURNS);
  res = new Float64Array(SM);
  work = newPos();
  pathNode = new Int32Array(MAX_DEPTH);
  pathEntry = new Int32Array(MAX_DEPTH);
  leafV = new Float32Array(SM);
}

const K = 1 / SEARCH_CONFIG.temp;

function staticValues(s: Search, p: Pos, out: Float32Array, at: number): void {
  if (p.seats === 2) {
    const d = (CNT[0] as number) - (CNT[1] as number);
    const v = 1 / (1 + Math.exp(-d * K));
    out[at] = v;
    out[at + 1] = 1 - v;
    for (let seat = 2; seat < SM; seat += 1) out[at + seat] = 0;
    return;
  }
  const res = s.res;
  const seats = p.seats;
  let max = -Infinity;
  for (let seat = 0; seat < seats; seat += 1) {
    const x = ((CNT[seat] as number) + SEARCH_CONFIG.breakKeep * (p.brk[seat] as number)) * K;
    res[seat] = x;
    if (x > max) max = x;
  }
  let sum = 0;
  for (let seat = 0; seat < seats; seat += 1) {
    res[seat] = Math.exp((res[seat] as number) - max);
    sum += res[seat] as number;
  }
  for (let seat = 0; seat < SM; seat += 1)
    out[at + seat] = seat < seats ? (res[seat] as number) / sum : 0;
}

function writeResult(s: Search, p: Pos, out: Float32Array, at: number): void {
  resultValues(p, s.res);
  for (let seat = 0; seat < SM; seat += 1)
    out[at + seat] = seat < p.seats ? (s.res[seat] as number) : 0;
}

/** Scores and sorts the children of a live node at position p. */
function expand(s: Search, node: number, p: Pos): void {
  const { tree, buf, tmpV, order } = s;
  const mover = tree.mover[node] as number;
  const n = genTurns(p, mover, buf);
  s.evals += n + 1;
  for (let i = 0; i < n; i += 1) {
    const t = buf[i] as number;
    make(p, t);
    if (advance(p, mover) < 0) writeResult(s, p, tmpV, i * SM);
    else staticValues(s, p, tmpV, i * SM);
    unmake(p, t);
    order[i] = Math.floor((1 - (tmpV[i * SM + mover] as number)) * 1048576) * 1024 + i;
  }
  p.turn = mover;
  const idx = order.subarray(0, n).sort();
  if (tree.used + n > tree.cap) tree.growEntries(tree.cap * 2);
  const f = tree.used;
  tree.used += n;
  tree.first[node] = f;
  tree.count[node] = n;
  const best = n ? (tmpV[((idx[0] as number) & 1023) * SM + mover] as number) : 0;
  let sum = 0;
  for (let j = 0; j < n; j += 1) {
    const i = (idx[j] as number) & 1023;
    const e = f + j;
    tree.turn[e] = buf[i] as number;
    for (let seat = 0; seat < SM; seat += 1) {
      tree.vals[e * SM + seat] = tmpV[i * SM + seat] as number;
    }
    const w = Math.exp(((tmpV[i * SM + mover] as number) - best) * SEARCH_CONFIG.prior);
    tree.prior[e] = w;
    sum += w;
    tree.cn[e] = 0;
    tree.cw[e] = 0;
    tree.kid[e] = -1;
  }
  for (let j = 0; j < n; j += 1) tree.prior[f + j] = (tree.prior[f + j] as number) / sum;
  for (let seat = 0; seat < SM; seat += 1) {
    tree.mm[node * SM + seat] = n ? (tree.vals[f * SM + seat] as number) : 0;
  }
}

function select(tree: Tree, node: number): number {
  const m = tree.mover[node] as number;
  const sqrtN = Math.sqrt((tree.visits[node] as number) + 1);
  const f = tree.first[node] as number;
  const end = f + (tree.count[node] as number);
  let best = -Infinity;
  let pick = f;
  for (let e = f; e < end; e += 1) {
    const visits = tree.cn[e] as number;
    let q: number;
    if (visits > 0) {
      q = (tree.cw[e] as number) / visits;
      q =
        (1 - SEARCH_CONFIG.alpha) * q +
        SEARCH_CONFIG.alpha * (tree.mm[(tree.kid[e] as number) * SM + m] as number);
    } else q = (tree.vals[e * SM + m] as number) - SEARCH_CONFIG.fpu;
    const score = q + (SEARCH_CONFIG.c * (tree.prior[e] as number) * sqrtN) / (1 + visits);
    if (score > best) {
      best = score;
      pick = e;
    }
    if (visits === 0) break; // later unvisited children rank below this one in both value and prior
  }
  return pick;
}

function updateMinimax(tree: Tree, node: number): void {
  const m = tree.mover[node] as number;
  const f = tree.first[node] as number;
  const end = f + (tree.count[node] as number);
  let best = -Infinity;
  let src = -1;
  let srcVals = true;
  for (let e = f; e < end; e += 1) {
    const k = tree.kid[e] as number;
    const v = k >= 0 ? (tree.mm[k * SM + m] as number) : (tree.vals[e * SM + m] as number);
    if (v > best) {
      best = v;
      src = k >= 0 ? k : e;
      srcVals = k < 0;
    }
    if (k < 0) break; // unopened children come in falling static value
  }
  if (src < 0) return;
  const from = srcVals ? tree.vals : tree.mm;
  for (let seat = 0; seat < SM; seat += 1)
    tree.mm[node * SM + seat] = from[src * SM + seat] as number;
}

function iterate(s: Search, root: number, rootPos: Pos): void {
  const { tree, work, pathNode, pathEntry, leafV } = s;
  copyPos(rootPos, work);
  let node = root;
  let depth = 0;
  for (;;) {
    if (tree.term[node] === 1) {
      for (let seat = 0; seat < SM; seat += 1) leafV[seat] = tree.mm[node * SM + seat] as number;
      break;
    }
    const e = select(tree, node);
    pathNode[depth] = node;
    pathEntry[depth] = e;
    depth += 1;
    make(work, tree.turn[e] as number);
    let kid = tree.kid[e] as number;
    if (kid >= 0) {
      work.turn = tree.mover[kid] as number;
      node = kid;
      continue;
    }
    const next = advance(work, tree.mover[node] as number);
    kid = tree.node(next);
    tree.kid[e] = kid;
    if (next < 0) {
      tree.term[kid] = 1;
      writeResult(s, work, tree.mm, kid * SM);
      for (let seat = 0; seat < SM; seat += 1) leafV[seat] = tree.mm[kid * SM + seat] as number;
      break;
    }
    expand(s, kid, work);
    const from = tree.first[kid] as number;
    for (let seat = 0; seat < SM; seat += 1) leafV[seat] = tree.vals[from * SM + seat] as number;
    break;
  }
  for (let d = depth - 1; d >= 0; d -= 1) updateMinimax(tree, pathNode[d] as number);
  for (let d = depth - 1; d >= 0; d -= 1) {
    const at = pathNode[d] as number;
    const e = pathEntry[d] as number;
    tree.visits[at] = (tree.visits[at] as number) + 1;
    tree.cn[e] = (tree.cn[e] as number) + 1;
    tree.cw[e] = (tree.cw[e] as number) + (leafV[tree.mover[at] as number] as number);
  }
}

function rootOf(tree: Tree, t: number, visits: number, mean: number): SearchRoot {
  const brk = turnBreak(t);
  const move: Move = {
    from: turnFrom(t),
    to: turnTo(t),
    ...(brk >= 0 && { break: edgeName(brk) }),
  };
  return { move, edge: edgeName(turnWall(t)), visits, mean };
}

/**
 * Searches the move phase of `seat`'s turn and returns every root move with its visits and mean value, most visited
 * first, then the higher mean, then the one-turn reading's order: entry 0 is the move the search plays. A turn with
 * one legal move returns it without searching.
 */
export function searchRoots(game: WallState, seat: WallSeat): SearchRoot[] {
  const ids = playingIds(game);
  const mover = ids.indexOf(seat.id);
  if (mover < 0) return [];
  const s = new Search();
  const { tree } = s;
  const pos = fromState(game, ids);
  const root = tree.node(mover);
  pos.turn = mover;
  expand(s, root, pos);
  const f = tree.first[root] as number;
  const n = tree.count[root] as number;
  if (n === 1) return [rootOf(tree, tree.turn[f] as number, 0, 0)];
  if (n > 1) {
    // every iteration costs at least one unit, so the loop ends even where nothing is left to expand
    while (s.evals < SEARCH_CONFIG.work) {
      iterate(s, root, pos);
      s.evals += 1;
    }
  }
  const entries = Array.from({ length: n }, (_, j) => f + j);
  const mean = (e: number): number => (tree.cw[e] as number) / Math.max(1, tree.cn[e] as number);
  entries.sort(
    (a, b) => (tree.cn[b] as number) - (tree.cn[a] as number) || mean(b) - mean(a) || a - b,
  );
  return entries.map((e) => rootOf(tree, tree.turn[e] as number, tree.cn[e] as number, mean(e)));
}
