// Flat Monte Carlo: every candidate turn is judged by how noisy-greedy playouts from it end.
// Candidates are the turns ranked best by the expert's one-turn reading (placements: the best cells by its placement
// value). Optionally the opponent's first reply is fixed to the expert's own reading. Playouts are spread over the
// candidates by successive halving within a time budget; the best mean result (win/draw/loss plus a margin term) wins.
import { DONE, MOVE, SETUP, SQUARE, CIRCLE, TOTAL, duelBoard, play, trioBoard, type Board, type Turn } from '../core.ts';
import type { WallStrategy } from '../lab.ts';
import {
  EXPERT_W,
  MAXT,
  ROOT,
  addPawn,
  apply,
  copyPos,
  fromBoard,
  genTurns,
  newPos,
  placementValues,
  rootInfo,
  startMoves,
  toTurn,
  turnValue,
  type Pos,
} from './rollout.fast.ts';
import { playout, policyTurn, type Outcome, type Policy } from './rollout.play.ts';
import { expertMove } from './rollout.expert.ts';

interface Config {
  /** Candidate turns kept from the one-turn ranking (0 = all). */
  n: number;
  /** Time per move decision, ms. */
  ms: number;
  /** Weight of the cell margin (per 49 cells) next to win/draw/loss. */
  lambda: number;
  /** The opponent's first reply before the playouts: 0 none (policy), 1 expert 3-turn reading, 2 its 2-turn, 3 greedy. */
  reply: number;
  /** Opponent turns modelled before the playouts (2: both rivals on the three-seat board). */
  rd: number;
  /** Use the expert reply (reply 1) while the opponents keep answering as the expert reads, else none (reply 0). */
  adapt: boolean;
  /** Share of the move budget the replies may use before lower-ranked candidates are dropped. */
  share: number;
  /** Placement: candidate cells, and time per placement decision (ms); pms 0 = the expert's greedy placement. */
  pn: number;
  pms: number;
  policy: Policy;
}

const num = (params: Record<string, string>, key: string, fallback: number): number =>
  params[key] !== undefined ? Number(params[key]) : fallback;

function configOf(params: Record<string, string>): Config {
  return {
    n: num(params, 'n', 12),
    ms: num(params, 'ms', 80),
    lambda: num(params, 'lambda', 0.5),
    reply: num(params, 'reply', 0),
    adapt: num(params, 'adapt', 1) === 1,
    rd: num(params, 'rd', 1),
    share: num(params, 'share', 0.45),
    pn: num(params, 'pn', 8),
    pms: num(params, 'pms', 120),
    policy: {
      k: num(params, 'k', 0),
      eps: num(params, 'eps', 0),
      temp: num(params, 'temp', 1),
      cut: num(params, 'cut', 1) === 1,
      depth: num(params, 'depth', 0),
      w: EXPERT_W,
    },
  };
}

/** Counters of the decisions so far (read by scratch tools). */
export const STATS = { decisions: 0, playouts: 0, plies: 0, candidates: 0 };

/** Score of an ended or cut playout for seat `me`: 1 win, 0.5 draw, 0 loss, plus lambda * margin / 49. */
function scoreOf(points: ArrayLike<number>, first: number, seats: number, me: number, lambda: number): number {
  let best = -1e9;
  for (let s = 0; s < seats; s += 1) if (s !== me && (points[s] as number) > best) best = points[s] as number;
  const margin = (points[me] as number) - best;
  const win = first === -1 ? 0.5 : first === me ? 1 : 0;
  return win + (lambda * margin) / 49;
}

/** Score of a playout outcome for `me`; a playout stopped at its depth is judged by its static standing. */
function outcomeScore(out: Outcome, seats: number, me: number, lambda: number): number {
  if (!out.stopped) return scoreOf(out.points, out.order[0] as number, seats, me, lambda);
  const v = out.value;
  if (v >= 25) return 1 + (lambda * (v - 60)) / 49;
  if (v <= -25) return (lambda * (v + 60)) / 49;
  return 1 / (1 + Math.exp(-v / 3)) + (lambda * v) / 49;
}

/** Score of a finished position for `me`. */
function finalScore(pos: Pos, me: number, lambda: number): number {
  const draw = pos.seats === 2 && pos.points[0] === pos.points[1] && pos.biggest[0] === pos.biggest[1];
  return scoreOf(pos.points, draw ? -1 : (pos.order[0] as number), pos.seats, me, lambda);
}

const sums = new Float64Array(MAXT);
const counts = new Int32Array(MAXT);
const fixed = new Float64Array(MAXT); // exact score when the candidate needs no playout, else NaN

/**
 * Successive halving over `count` candidates until `deadline`: `run(c)` plays one playout and returns its score.
 * Returns the candidate with the best mean.
 */
function halve(count: number, deadline: number, run: (c: number) => number): number {
  const mean = (c: number): number =>
    Number.isNaN(fixed[c] as number)
      ? counts[c]
        ? (sums[c] as number) / (counts[c] as number)
        : -1e9
      : (fixed[c] as number);
  let live = Array.from({ length: count }, (_, c) => c);
  const rounds = Math.max(1, Math.ceil(Math.log2(count)));
  for (let round = 0; round < rounds && live.length > 1; round += 1) {
    const now = performance.now();
    const roundEnd = now + (deadline - now) / (rounds - round);
    let any = true;
    let open = performance.now() < roundEnd;
    while (any && open) {
      any = false;
      for (const c of live) {
        if (!Number.isNaN(fixed[c] as number)) continue;
        any = true;
        sums[c] = (sums[c] as number) + run(c);
        counts[c] = (counts[c] as number) + 1;
        STATS.playouts += 1;
        if (performance.now() >= roundEnd) {
          open = false;
          break;
        }
      }
    }
    live.sort((a, b) => mean(b) - mean(a));
    live = live.slice(0, Math.max(1, Math.ceil(live.length / 2)));
  }
  live.sort((a, b) => mean(b) - mean(a));
  return live[0] as number;
}

function resetStats(count: number): void {
  for (let c = 0; c < count; c += 1) {
    sums[c] = 0;
    counts[c] = 0;
    fixed[c] = NaN;
  }
}

const root = newPos();
const turns = new Int32Array(MAXT);
const values = new Float64Array(MAXT);
const pool: Pos[] = [];

interface Notes {
  /** The position right after my last move, to check the opponents' answers against the expert's reading. */
  post?: Pos;
  hits: number;
  misses: number;
}

const notesOf = (memo: Record<string, unknown>): Notes => {
  if (!memo.rollout) memo.rollout = { hits: 0, misses: 0 } satisfies Notes;
  return memo.rollout as Notes;
};

const guess = newPos();
/** Whether the opponents answered my last move as the expert reads (their turns since, replayed). */
function answeredAsExpert(post: Pos, now: Pos, me: number): boolean {
  copyPos(guess, post);
  let steps = 0;
  while (guess.phase !== DONE && guess.turn !== me && steps < 3) {
    const t = expertMove(guess);
    if (t < 0) return false;
    apply(guess, t);
    steps += 1;
  }
  for (let e = 0; e < guess.walls.length; e += 1) if (guess.walls[e] !== now.walls[e]) return false;
  for (let p = 0; p < now.np; p += 1) if (guess.pc[p] !== now.pc[p]) return false;
  return true;
}

function decideMove(board: Board, config: Config, random: () => number, memo: Record<string, unknown>): Turn {
  const started = performance.now();
  const me = board.turn;
  fromBoard(board, root);
  const notes = notesOf(memo);
  let reply = config.reply;
  if (config.adapt) {
    const post = notes.post;
    if (post && post.seats === root.seats && post.np === root.np && root.built > post.built) {
      if (answeredAsExpert(post, root, me)) notes.hits += 1;
      else notes.misses += 1;
    }
    reply = notes.misses === 0 || notes.hits >= 4 * notes.misses ? 1 : 0;
  }
  const choice = chooseMove(config, reply, random, started, me);
  if (config.adapt) {
    if (!notes.post) notes.post = newPos();
    copyPos(notes.post, root);
    apply(notes.post, choice);
  }
  return toTurn(choice);
}

function chooseMove(config: Config, reply: number, random: () => number, started: number, me: number): number {
  const n = genTurns(root, me, turns);
  if (n === 1) return turns[0] as number;
  rootInfo(root, me, config.policy.w);
  for (let i = 0; i < n; i += 1) values[i] = turnValue(root, turns[i] as number, me, ROOT.held, ROOT.price, config.policy.w);
  const ranked = Array.from({ length: n }, (_, i) => i).sort((a, b) => (values[b] as number) - (values[a] as number) || a - b);
  let cands = ranked.slice(0, config.n > 0 ? Math.min(config.n, n) : n);
  while (pool.length < cands.length) pool.push(newPos());
  resetStats(cands.length);
  // replies are read in rank order; candidates whose reply does not fit in the reply share of the budget are dropped
  const replyEnd = started + config.ms * config.share;
  for (let c = 0; c < cands.length; c += 1) {
    if (c >= 2 && reply > 0 && performance.now() > replyEnd) {
      cands = cands.slice(0, c);
      break;
    }
    const pos = pool[c] as Pos;
    copyPos(pos, root);
    apply(pos, turns[cands[c] as number] as number);
    for (let k = 0; k < config.rd && pos.phase !== DONE && reply > 0 && pos.turn !== me; k += 1) {
      const t =
        reply === 1
          ? expertMove(pos)
          : reply === 2
            ? expertMove(pos, [8, 5])
            : policyTurn(pos, { ...config.policy, temp: 0, eps: 0, k: 0 }, random);
      if (t < 0) break;
      apply(pos, t);
    }
    if (pos.phase === DONE) fixed[c] = finalScore(pos, me, config.lambda);
  }
  const best = halve(cands.length, started + config.ms, (c) => {
    const out = playout(pool[c] as Pos, config.policy, random, me);
    STATS.plies += out.plies;
    return outcomeScore(out, root.seats, me, config.lambda);
  });
  STATS.decisions += 1;
  STATS.candidates += cands.length;
  return turns[cands[best] as number] as number;
}

const setupPos = newPos();
const simPos = newPos();
const pv = new Float64Array(TOTAL);

/** The best two open cells by placement value (stable by cell). */
function topTwo(pos: Pos, seat: number): [number, number] {
  placementValues(pos, seat, pv);
  let a = -1;
  let b = -1;
  for (let c = 0; c < TOTAL; c += 1) {
    const v = pv[c] as number;
    if (Number.isNaN(v)) continue;
    if (a < 0 || v > (pv[a] as number)) {
      b = a;
      a = c;
    } else if (b < 0 || v > (pv[b] as number)) b = c;
  }
  return [a, b < 0 ? a : b];
}

/** Kinds the seat may still place. */
function kindsLeft(pos: Pos, seat: number, duel: boolean): number[] {
  if (duel) return [SQUARE];
  let square = false;
  let circle = false;
  for (let p = 0; p < pos.np; p += 1) {
    if (pos.po[p] !== seat) continue;
    if (pos.pk[p] === SQUARE) square = true;
    else circle = true;
  }
  const out: number[] = [];
  if (!square) out.push(SQUARE);
  if (!circle) out.push(CIRCLE);
  return out;
}

function decidePlacement(board: Board, config: Config, random: () => number): Turn {
  const started = performance.now();
  const me = board.setup[board.setupAt] as number;
  fromBoard(board, setupPos);
  const kinds = kindsLeft(setupPos, me, board.duel);
  placementValues(setupPos, me, pv);
  const cells = Array.from({ length: TOTAL }, (_, c) => c)
    .filter((c) => !Number.isNaN(pv[c] as number))
    .sort((a, b) => (pv[b] as number) - (pv[a] as number) || a - b);
  if (config.pms <= 0) return { place: cells[0] as number, kind: kinds[Math.floor(random() * kinds.length)] as number };
  const cands: { cell: number; kind: number }[] = [];
  for (const cell of cells.slice(0, config.pn)) for (const kind of kinds) cands.push({ cell, kind });
  const rest = board.setup.slice(board.setupAt + 1);
  resetStats(cands.length);
  const best = halve(cands.length, started + config.pms, (c) => {
    const cand = cands[c] as { cell: number; kind: number };
    copyPos(simPos, setupPos);
    addPawn(simPos, cand.cell, me, cand.kind);
    for (const seat of rest) {
      const [a, b] = topTwo(simPos, seat);
      const left = kindsLeft(simPos, seat, board.duel);
      const cell = seat === me ? a : random() < 0.5 ? a : b;
      addPawn(simPos, cell, seat, left[Math.floor(random() * left.length)] as number);
    }
    startMoves(simPos, board.first);
    if (simPos.phase === DONE) return finalScore(simPos, me, config.lambda);
    const out = playout(simPos, config.policy, random, me);
    return outcomeScore(out, simPos.seats, me, config.lambda);
  });
  return { place: cands[best]?.cell as number, kind: cands[best]?.kind as number };
}

// Warm-up at load (outside any timed decision): compiles the playout, reading and placement code paths, so the first
// decision of a match is not run by the interpreter.
{
  const warm = configOf({});
  let seed = 12345;
  const random = (): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed / 4294967296;
  };
  for (const make of [() => duelBoard(0), () => trioBoard()]) {
    const board = make();
    const until = performance.now() + 150;
    while (board.phase === SETUP) {
      const turn = decidePlacement(board, { ...warm, pms: 10 }, random);
      play(board, turn);
    }
    const memo: Record<string, unknown> = {};
    while (board.phase === MOVE && performance.now() < until) {
      play(board, decideMove(board, { ...warm, ms: 10 }, random, memo));
    }
  }
  STATS.decisions = 0;
  STATS.playouts = 0;
  STATS.plies = 0;
  STATS.candidates = 0;
}

export default function rollout(params: Record<string, string>): WallStrategy {
  const config = configOf(params);
  return {
    name: 'rollout',
    decide(board: Board, { random, memo }): Turn {
      if (board.phase === SETUP) {
        delete notesOf(memo).post;
        return decidePlacement(board, config, random);
      }
      return decideMove(board, config, random, memo);
    },
  };
}
