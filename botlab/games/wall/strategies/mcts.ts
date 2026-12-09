// `mcts`: PUCT tree search over whole turns (move + wall). Every node, when first reached, scores all its children
// with a fast one-turn reading (mcts.fast.ts: walking-distance territory less open borders, ~0.7 µs a child) and keeps
// them sorted; the scores give the priors, the first value of an unvisited child, and the leaf value (the best child's
// score, a one-ply reading). Unvisited children are opened in prior order, so the tree widens progressively. Values are
// win chances per seat: a duel squashes the territory lead with a sigmoid, the three-seat board takes a softmax over
// seats (only first place counts there) and every node maximises its own seat's value (max^n backup).
// The tree lives in preallocated typed-array pools (no allocation per node, so no long GC pauses); between turns the
// subtree of the position reached is copied into a second pool and the search continues from it.
import { CIRCLE, SETUP, SIZE, SQUARE, TOTAL, type Board, type Turn } from '../core.ts';
import type { WallStrategy } from '../lab.ts';
import {
  CNT,
  GAPS,
  advance,
  copyPos,
  fromBoard,
  genTurns,
  make,
  newPos,
  resultValues,
  scan,
  toTurn,
  unmake,
  type Pos,
} from './mcts.fast.ts';

export interface Params {
  ms: number; // time per decision
  work: number; // when > 0, stop after this many child evaluations instead of after `ms`: the same position then always gets the same move, on any machine
  c: number; // PUCT exploration
  temp: number; // cells of lead for one logit of win chance
  prior: number; // prior sharpness: logits per unit of win chance
  gap: number; // open-border weight
  fpu: number; // first-play value reduction for unvisited children
  leaf: number; // 0: the node's own static value, 1: its best child's
  reuse: number; // keep the tree between turns
  alpha: number; // implicit minimax: weight of the tree's minimax of static values in a child's value
  place: number; // 0: the expert's greedy placement, 1: search the best few cells (and kinds)
  pk: number; // cells read by the placement search
  pc: number; // UCB exploration among placement candidates
  bk: number; // cells of value for a seat still holding its break (three-seat board)
  kw: number; // when > 0, logits per cell of lead grow with the walls standing: kw * max(walls, wmin)
  wmin: number;
  pcell: number; // when > 0, prior logits per cell of the mover's lead (else `prior` per unit of value)
}

export const DEFAULTS: Params = {
  ms: 80,
  work: 0,
  c: 1.0,
  temp: 4,
  prior: 12,
  gap: 0,
  fpu: 0,
  leaf: 1,
  reuse: 1,
  alpha: 0.7,
  place: 0,
  pk: 8,
  pc: 0.3,
  bk: 0,
  kw: 0,
  wmin: 4,
  pcell: 0,
};

const SM = 3; // value stride: one slot per seat on every board

/** A search tree in flat arrays. Child entries of a node are contiguous, best static value first. */
class Tree {
  cap = 0;
  turn = new Int32Array(0);
  prior = new Float32Array(0);
  vals = new Float32Array(0); // the child's static value per seat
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
  mm = new Float32Array(0); // terminal values, or the minimax of static values below the node
  nodes = 0;
  constructor(cap: number, ncap: number) {
    this.growEntries(cap);
    this.growNodes(ncap);
  }
  growEntries(cap: number): void {
    const grow = <T extends Int32Array | Float32Array>(old: T, make: (n: number) => T, stride = 1): T => {
      const next = make(cap * stride);
      next.set(old.subarray(0, this.used * stride) as never);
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
  reset(): void {
    this.used = 0;
    this.nodes = 0;
  }
  node(mover: number): number {
    if (this.nodes >= this.ncap) this.growNodes(this.ncap * 2);
    const id = this.nodes++;
    this.mover[id] = mover;
    this.first[id] = 0;
    this.count[id] = 0;
    this.visits[id] = 0;
    this.term[id] = 0;
    return id;
  }
}

const buf = new Int32Array(1024);
const tmpV = new Float32Array(1024 * SM);
const order = new Int32Array(1024);
const res = new Float64Array(3);
const lead = new Float64Array(3); // per seat: its score less the best rival's, from the last staticValues
const leadV = new Float64Array(1024);

function staticValues(p: Pos, P: Params, out: Float32Array, at: number): void {
  const k = P.kw > 0 ? P.kw * Math.max(p.nw, P.wmin) : 1 / P.temp;
  if (p.seats === 2) {
    const d = (CNT[0] as number) - P.gap * (GAPS[0] as number) - ((CNT[1] as number) - P.gap * (GAPS[1] as number));
    lead[0] = d;
    lead[1] = -d;
    const v = 1 / (1 + Math.exp(-d * k));
    out[at] = v;
    out[at + 1] = 1 - v;
    out[at + 2] = 0;
    return;
  }
  let max = -Infinity;
  for (let s = 0; s < 3; s += 1) {
    const x = ((CNT[s] as number) - P.gap * (GAPS[s] as number) + P.bk * (p.brk[s] as number)) * k;
    res[s] = x;
    if (x > max) max = x;
  }
  for (let s = 0; s < 3; s += 1) {
    let rival = -Infinity;
    for (let o = 0; o < 3; o += 1) if (o !== s && (res[o] as number) > rival) rival = res[o] as number;
    lead[s] = ((res[s] as number) - rival) / k;
  }
  let sum = 0;
  for (let s = 0; s < 3; s += 1) {
    res[s] = Math.exp((res[s] as number) - max);
    sum += res[s] as number;
  }
  for (let s = 0; s < 3; s += 1) out[at + s] = (res[s] as number) / sum;
}

function writeResult(p: Pos, out: Float32Array, at: number): void {
  resultValues(p, res);
  for (let s = 0; s < SM; s += 1) out[at + s] = s < p.seats ? (res[s] as number) : 0;
}

/** Scores and sorts the children of a live node at position p (p.turn is the mover). */
/** Child evaluations done so far: the search's unit of work, which a `work` budget counts. */
let evals = 0;

function expand(tree: Tree, node: number, p: Pos, P: Params): void {
  const mover = tree.mover[node] as number;
  const n = genTurns(p, mover, buf);
  evals += n + 1;
  for (let i = 0; i < n; i += 1) {
    const t = buf[i] as number;
    make(p, t);
    if (advance(p, mover) < 0) {
      writeResult(p, tmpV, i * SM);
      leadV[i] = ((tmpV[i * SM + mover] as number) - 0.5) * 100;
    } else {
      staticValues(p, P, tmpV, i * SM);
      leadV[i] = lead[mover] as number;
    }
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
  let bestLead = -Infinity;
  for (let i = 0; i < n; i += 1) if ((leadV[i] as number) > bestLead) bestLead = leadV[i] as number;
  let sum = 0;
  for (let j = 0; j < n; j += 1) {
    const i = (idx[j] as number) & 1023;
    const e = f + j;
    tree.turn[e] = buf[i] as number;
    for (let s = 0; s < SM; s += 1) tree.vals[e * SM + s] = tmpV[i * SM + s] as number;
    const w =
      P.pcell > 0
        ? Math.exp(((leadV[i] as number) - bestLead) * P.pcell)
        : Math.exp(((tmpV[i * SM + mover] as number) - best) * P.prior);
    tree.prior[e] = w;
    sum += w;
    tree.cn[e] = 0;
    tree.cw[e] = 0;
    tree.kid[e] = -1;
  }
  for (let j = 0; j < n; j += 1) tree.prior[f + j] = (tree.prior[f + j] as number) / sum;
  for (let s = 0; s < SM; s += 1) tree.mm[node * SM + s] = n ? (tree.vals[f * SM + s] as number) : 0;
}

function select(tree: Tree, node: number, P: Params): number {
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
      if (P.alpha > 0) q = (1 - P.alpha) * q + P.alpha * (tree.mm[(tree.kid[e] as number) * SM + m] as number);
    } else q = (tree.vals[e * SM + m] as number) - P.fpu;
    const score = q + (P.c * (tree.prior[e] as number) * sqrtN) / (1 + visits);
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
  for (let s = 0; s < SM; s += 1) tree.mm[node * SM + s] = from[src * SM + s] as number;
}

const work = newPos();
const pathNode = new Int32Array(512);
const pathEntry = new Int32Array(512);
const leafV = new Float32Array(SM);

function iterate(tree: Tree, root: number, rootPos: Pos, P: Params): void {
  copyPos(rootPos, work);
  let node = root;
  let depth = 0;
  for (;;) {
    if (tree.term[node] === 1) {
      for (let s = 0; s < SM; s += 1) leafV[s] = tree.mm[node * SM + s] as number;
      break;
    }
    const e = select(tree, node, P);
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
      writeResult(work, tree.mm, kid * SM);
      for (let s = 0; s < SM; s += 1) leafV[s] = tree.mm[kid * SM + s] as number;
      break;
    }
    expand(tree, kid, work, P);
    const from = P.leaf === 1 ? (tree.first[kid] as number) : e;
    for (let s = 0; s < SM; s += 1) leafV[s] = tree.vals[from * SM + s] as number;
    break;
  }
  if (P.alpha > 0) for (let d = depth - 1; d >= 0; d -= 1) updateMinimax(tree, pathNode[d] as number);
  for (let d = depth - 1; d >= 0; d -= 1) {
    const at = pathNode[d] as number;
    const e = pathEntry[d] as number;
    tree.visits[at] = (tree.visits[at] as number) + 1;
    tree.cn[e] = (tree.cn[e] as number) + 1;
    tree.cw[e] = (tree.cw[e] as number) + (leafV[tree.mover[at] as number] as number);
  }
}

// ---- Tree reuse ----------------------------------------------------------------------------------------------------

function samePos(a: Pos, b: Pos): boolean {
  if (a.np !== b.np) return false;
  for (let i = 0; i < a.np; i += 1) if (a.cell[i] !== b.cell[i]) return false;
  for (let e = 0; e < 98; e += 1) if (a.walls[e] !== b.walls[e]) return false;
  for (let s = 0; s < 3; s += 1) if (a.brk[s] !== b.brk[s]) return false;
  return true;
}

/** The node of the current position among the old tree's nodes a few turns below `node`, or -1. */
function findNode(tree: Tree, node: number, oldPos: Pos, now: Pos, seat: number, depth: number): number {
  if (depth === 0 || tree.term[node] === 1) return -1;
  const f = tree.first[node] as number;
  const end = f + (tree.count[node] as number);
  for (let e = f; e < end; e += 1) {
    const kid = tree.kid[e] as number;
    if (kid < 0 || tree.term[kid] === 1) continue;
    const t = tree.turn[e] as number;
    make(oldPos, t);
    const found =
      tree.mover[kid] === seat && samePos(oldPos, now) ? kid : findNode(tree, kid, oldPos, now, seat, depth - 1);
    unmake(oldPos, t);
    if (found >= 0) return found;
  }
  return -1;
}

/** Copies the subtree under `a` of `src` into `dst`; returns its id there. */
function copyTree(src: Tree, a: number, dst: Tree): number {
  const b = dst.node(src.mover[a] as number);
  dst.term[b] = src.term[a] as number;
  dst.visits[b] = src.visits[a] as number;
  for (let s = 0; s < SM; s += 1) dst.mm[b * SM + s] = src.mm[a * SM + s] as number;
  const n = src.count[a] as number;
  if (n === 0) return b;
  const sf = src.first[a] as number;
  if (dst.used + n > dst.cap) dst.growEntries(Math.max(dst.cap * 2, dst.used + n));
  const f = dst.used;
  dst.used += n;
  dst.first[b] = f;
  dst.count[b] = n;
  dst.turn.set(src.turn.subarray(sf, sf + n), f);
  dst.prior.set(src.prior.subarray(sf, sf + n), f);
  dst.vals.set(src.vals.subarray(sf * SM, (sf + n) * SM), f * SM);
  dst.cn.set(src.cn.subarray(sf, sf + n), f);
  dst.cw.set(src.cw.subarray(sf, sf + n), f);
  for (let j = 0; j < n; j += 1) {
    const k = src.kid[sf + j] as number;
    dst.kid[f + j] = k >= 0 ? copyTree(src, k, dst) : -1;
  }
  return b;
}

interface Memo {
  trees?: [Tree, Tree];
  cur?: number;
  root?: number;
  pos?: Pos;
}

function treesOf(memo: Memo): [Tree, Tree] {
  if (!memo.trees) {
    memo.trees = [new Tree(1 << 18, 1 << 15), new Tree(1 << 18, 1 << 15)];
    memo.cur = 0;
  }
  return memo.trees;
}

/** The tree and root for the position: the reused subtree when the last search saw it, else a fresh root. */
function rootFor(memo: Memo, pos: Pos, seat: number, P: Params): { tree: Tree; root: number } {
  const trees = treesOf(memo);
  const old = trees[memo.cur as number];
  let found = -1;
  if (P.reuse && memo.pos && memo.root !== undefined && memo.pos.seats === pos.seats) {
    const r = memo.root;
    if (old.term[r] !== 1 && old.mover[r] === seat && samePos(memo.pos, pos)) found = r;
    else found = findNode(old, r, memo.pos, pos, seat, pos.seats + 1);
  }
  const next = 1 - (memo.cur as number);
  const tree = trees[next];
  tree.reset();
  let root: number;
  if (found >= 0) root = copyTree(old, found, tree);
  else {
    root = tree.node(seat);
    pos.turn = seat;
    expand(tree, root, pos, P);
  }
  memo.cur = next;
  return { tree, root };
}

export interface Stats {
  iters: number;
  setupMs?: number;
  nodes?: number;
  entries?: number;
  reused?: number;
  value?: number;
  depth?: number;
}

function pvDepth(tree: Tree, root: number): number {
  let d = 0;
  let at = root;
  while (at >= 0 && tree.term[at] !== 1 && (tree.count[at] as number) > 0) {
    const f = tree.first[at] as number;
    let best = f;
    for (let e = f + 1; e < f + (tree.count[at] as number); e += 1) if ((tree.cn[e] as number) > (tree.cn[best] as number)) best = e;
    if ((tree.cn[best] as number) === 0) break;
    at = tree.kid[best] as number;
    d += 1;
  }
  return d;
}

export function decideMove(board: Board, seat: number, P: Params, memo: Memo, stats?: Stats): Turn {
  const started = performance.now();
  const from = evals;
  const pos = fromBoard(board);
  const { tree, root } = rootFor(memo, pos, seat, P);
  memo.root = root;
  memo.pos = pos;
  const f = tree.first[root] as number;
  const n = tree.count[root] as number;
  if (stats) {
    stats.reused = tree.visits[root];
    stats.setupMs = performance.now() - started;
  }
  if (n === 1) return toTurn(tree.turn[f] as number);
  let iters = 0;
  const deadline = started + P.ms;
  if (P.work > 0) {
    // every iteration costs at least one unit, so the loop ends even where nothing is left to expand
    while (evals - from < P.work) {
      iterate(tree, root, pos, P);
      evals += 1;
      iters += 1;
    }
  } else {
    while (performance.now() < deadline) {
      iterate(tree, root, pos, P);
      iters += 1;
    }
  }
  let best = f;
  for (let e = f + 1; e < f + n; e += 1) {
    const ce = tree.cn[e] as number;
    const cb = tree.cn[best] as number;
    if (ce > cb || (ce === cb && ce > 0 && (tree.cw[e] as number) / ce > (tree.cw[best] as number) / cb)) best = e;
  }
  if (stats) {
    stats.iters = iters;
    stats.depth = pvDepth(tree, root);
    stats.nodes = tree.nodes;
    stats.entries = tree.used;
    stats.value = (tree.cw[best] as number) / Math.max(1, tree.cn[best] as number);
  }
  return toTurn(tree.turn[best] as number);
}

// ---- Placement ---------------------------------------------------------------------------------------------------

function addPawn(p: Pos, seat: number, cell: number, kind: number): void {
  const i = p.np;
  p.cell[i] = cell;
  p.owner[i] = seat;
  p.kind[i] = kind;
  p.at[cell] = i;
  p.np = i + 1;
}

/** The expert's placement value (cells reached first, less the largest rival's, less a tenth of the centre offset). */
function placeValue(p: Pos, seat: number, cell: number): number {
  addPawn(p, seat, cell, SQUARE);
  scan(p);
  p.np -= 1;
  p.at[cell] = -1;
  let rival = 0;
  for (let s = 0; s < p.seats; s += 1) if (s !== seat && (CNT[s] as number) > rival) rival = CNT[s] as number;
  const offset = Math.abs((cell % SIZE) - 3) + Math.abs(Math.floor(cell / SIZE) - 3);
  return (CNT[seat] as number) - rival - offset / 10;
}

function bestCell(p: Pos, seat: number): number {
  let best = -Infinity;
  let pick = -1;
  for (let c = 0; c < TOTAL; c += 1) {
    if ((p.at[c] as number) >= 0) continue;
    const v = placeValue(p, seat, c);
    if (v > best) {
      best = v;
      pick = c;
    }
  }
  return pick;
}

function kindsLeft(p: Pos, seat: number, duel: boolean): number[] {
  if (duel) return [SQUARE];
  let sq = false;
  let ci = false;
  for (let i = 0; i < p.np; i += 1) {
    if (p.owner[i] !== seat) continue;
    if (p.kind[i] === SQUARE) sq = true;
    else ci = true;
  }
  const kinds: number[] = [];
  if (!sq) kinds.push(SQUARE);
  if (!ci) kinds.push(CIRCLE);
  return kinds;
}

interface Candidate {
  cell: number;
  kind: number;
  pos: Pos;
  root: number;
  n: number;
  w: number;
}

function decidePlacement(board: Board, seat: number, P: Params, memo: Memo, random: () => number): Turn {
  const started = performance.now();
  const base = fromBoard(board);
  const kinds = kindsLeft(base, seat, board.duel);
  const cells: { cell: number; value: number }[] = [];
  for (let c = 0; c < TOTAL; c += 1) {
    if ((base.at[c] as number) < 0) cells.push({ cell: c, value: placeValue(base, seat, c) });
  }
  cells.sort((a, b) => b.value - a.value);
  if (!P.place) {
    return { place: (cells[0] as { cell: number }).cell, kind: kinds[Math.floor(random() * kinds.length)] as number };
  }
  const trees = treesOf(memo);
  memo.cur = 1 - (memo.cur as number);
  const tree = trees[memo.cur];
  tree.reset();
  const list: Candidate[] = [];
  for (const { cell } of cells.slice(0, P.pk)) {
    for (const kind of kinds) {
      const pos = newPos();
      copyPos(base, pos);
      addPawn(pos, seat, cell, kind);
      // the remaining placements as the expert's greedy choice
      for (let k = board.setupAt + 1; k < board.setup.length; k += 1) {
        const s = board.setup[k] as number;
        addPawn(pos, s, bestCell(pos, s), kindsLeft(pos, s, board.duel)[0] as number);
      }
      const next = advance(pos, (board.first + pos.seats - 1) % pos.seats);
      const root = tree.node(next);
      if (next < 0) {
        tree.term[root] = 1;
        writeResult(pos, tree.mm, root * SM);
      } else {
        pos.turn = next;
        expand(tree, root, pos, P);
      }
      list.push({ cell, kind, pos, root, n: 0, w: 0 });
    }
  }
  const deadline = started + P.ms;
  let total = 0;
  while (performance.now() < deadline) {
    let pick = list[0] as Candidate;
    let best = -Infinity;
    for (const cand of list) {
      const score = cand.n === 0 ? 1e9 : cand.w / cand.n + P.pc * Math.sqrt(Math.log(total + 1) / cand.n);
      if (score > best) {
        best = score;
        pick = cand;
      }
    }
    iterate(tree, pick.root, pick.pos, P);
    pick.n += 1;
    pick.w += leafV[seat] as number;
    total += 1;
  }
  let chosen = list[0] as Candidate;
  for (const cand of list) if (cand.n > chosen.n) chosen = cand;
  memo.root = chosen.root;
  memo.pos = chosen.pos;
  return { place: chosen.cell, kind: chosen.kind };
}

export default function create(params: Record<string, string>): WallStrategy {
  const P: Params = { ...DEFAULTS };
  for (const [key, value] of Object.entries(params)) {
    if (key in P) (P as unknown as Record<string, number>)[key] = Number(value);
  }
  return {
    name: 'mcts',
    decide(board: Board, { seat, random, memo }): Turn {
      if (board.phase === SETUP) return decidePlacement(board, seat, P, memo as Memo, random);
      return decideMove(board, seat, P, memo as Memo);
    },
  };
}
