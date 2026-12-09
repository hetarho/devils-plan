// `race`: the expert's own reading shape (best 8 turns by a one-turn reading, then 5 replies, then 4; alpha-beta on
// two seats) with a board evaluation built on what decides Wall Go, the sealing race (race.eval.ts): sealed areas
// count exactly, contested cells go to the nearer seat (turn order breaks ties), plus the walls each seat still needs
// to cut its cells off from every rival pawn (a minimum edge cut), cells held two steps clear, and stuck pawns. The
// weights are a least-squares fit of the final margin over 38,518 positions of expert self-play.
// On the three-seat first board the reading is max^n, with the rivals' choices predicted by the expert's own outlook
// (they are built-in bots) and my own value by the race evaluation.
//
// Params (all optional): eval=expert (the built-in outlook inside the same reading: picks the expert's own moves),
// plies=8,5,4 / plies3=… (reading widths per depth), w<name>=x (duel weight) and t<name>=x (three-seat weight),
// dist=step|turn|lex (distance measure), cap=8 (max-flow cap), cuts=0 (no cut term), opp=expert|race (three-seat rival
// model), dopp=expert (model the duel rival too), place=8,4 (placement reading), placer=expert, time=0.8 / hard=1.4
// (soft and hard limits as fractions of the budget).
import {
  SETUP,
  TOTAL,
  clone,
  legalMoves,
  legalTurns,
  openSides,
  setupKinds,
  territory,
  type Board,
  type Turn,
} from '../core.ts';
import { EXPERT, outlook, placements } from '../expert.ts';
import type { WallStrategy } from '../lab.ts';
import { MODE, lastSealed, measure } from './race.eval.ts';

export interface RaceWeights {
  sealed: number;
  strict: number;
  tie: number;
  safe: number;
  gaps: number;
  mobility: number;
  stuck: number;
  cutLeft: number;
  raceWon: number;
  tempo: number;
  breaker: number;
  /** A board that ends won (cells), as the expert's `decided`. */
  decided: number;
}

export const RACE: RaceWeights = {
  sealed: 0.89,
  strict: 0.73,
  tie: 0.03,
  safe: 0.26,
  gaps: -0.08,
  mobility: 0.10,
  stuck: -1.54,
  cutLeft: -0.85,
  raceWon: 0,
  tempo: 1.42,
  breaker: 0,
  decided: 60,
};

/** Fitted on the positions before 20 walls and from 20 walls on (sealed early raised to 0.6: too few samples). */
export const RACE_EARLY: RaceWeights = {
  sealed: 0.6,
  strict: 0.43,
  tie: 0,
  safe: 0.16,
  gaps: 0,
  mobility: 0.2,
  stuck: -4.52,
  cutLeft: -1.15,
  raceWon: 0,
  tempo: 1.29,
  breaker: 0,
  decided: 60,
};
export const RACE_LATE: RaceWeights = {
  sealed: 0.99,
  strict: 0.82,
  tie: 0.15,
  safe: 0.28,
  gaps: -0.04,
  mobility: 0.12,
  stuck: -0.9,
  cutLeft: -0.59,
  raceWon: 0,
  tempo: 0.89,
  breaker: 0,
  decided: 60,
};

/**
 * The three-seat first board. Weights fitted on three-seat self-play (smaller, noisier) played worse than the duel
 * weights there (first place 35.8% against 42.5% in 120 first boards), so the board uses the duel weights.
 */
export const RACE3: RaceWeights = { ...RACE };

interface Values {
  /** Per seat: lead over the best rival, in cells. */
  values: number[];
  /** Per seat: sealed cells. */
  settled: number[];
  live: boolean;
}

/** `need` is the one seat whose value is wanted, or -1 for every seat (a cheap evaluation may fill them all anyway). */
interface Evaluate {
  (board: Board, mover: number, built: number, last: number, need: number): Values;
  /**
   * Whether a leaf must be read again with every seat and no wall marked as just built (the expert's outlook depends
   * on that wall; a mixed evaluation fills only the seat asked for while ordering).
   */
  usesBuilt: boolean;
  /** Whether a break used in a reading is marked as spent (the expert's readings keep the root's flags). */
  spends: boolean;
}

const leadOf = (values: readonly number[], mine: number): number => {
  let best = -Infinity;
  for (let seat = 0; seat < values.length; seat += 1) {
    if (seat !== mine && (values[seat] as number) > best) best = values[seat] as number;
  }
  return (values[mine] as number) - best;
};

/** The built-in evaluation, for every seat. `last` is the seat that just moved (the others' readings are replies). */
const expertEval: Evaluate = Object.assign(
  (board: Board, _mover: number, built: number, last: number, need: number): Values => {
    const values: number[] = [];
    const settled: number[] = [];
    let live = false;
    for (let seat = 0; seat < board.seats; seat += 1) {
      if (need >= 0 && seat !== need) {
        values.push(0);
        settled.push(0);
        continue;
      }
      const o = outlook(board, seat, seat === last ? built : -1, seat !== last);
      values.push(o.value);
      settled.push(o.settled);
      live = o.live;
    }
    return { values, settled, live };
  },
  { usesBuilt: true, spends: false },
);

function raceEval(duel: () => RaceWeights, w3: RaceWeights, cuts: boolean): Evaluate {
  const estimate: number[] = [0, 0, 0];
  const run = (board: Board, mover: number, _built: number, last: number): Values => {
    const n = board.seats;
    const w = n >= 3 ? w3 : duel();
    const raw = measure(board, mover, cuts);
    const { points, biggest } = lastSealed();
    const settled = points.slice(0, n);
    if (raw.over) {
      const exact = settled.map((p, s) => p + (biggest[s] as number) / 100);
      const values = exact.map((_, s) => {
        const margin = leadOf(exact, s);
        return (
          margin +
          (margin > 0 ? w.decided : margin === 0 ? w.decided / 2 : s !== last ? -w.decided : EXPERT.closing)
        );
      });
      return { values, settled, live: false };
    }
    for (let s = 0; s < n; s += 1) {
      estimate[s] =
        w.sealed * (raw.sealed[s] as number) +
        w.strict * (raw.strict[s] as number) +
        w.tie * (raw.tieFirst[s] as number) +
        w.safe * (raw.safe[s] as number) +
        w.gaps * (raw.gaps[s] as number) +
        w.mobility * (raw.mobility[s] as number) +
        w.stuck * (raw.stuck[s] as number) +
        w.cutLeft * (raw.cutLeft[s] as number) +
        w.raceWon * (raw.raceWon[s] as number) +
        (s === mover ? w.tempo : 0) +
        (board.breaker[s] ? w.breaker : 0);
    }
    const values: number[] = [];
    for (let s = 0; s < n; s += 1) values.push(leadOf(estimate.slice(0, n), s));
    return { values, settled, live: true };
  };
  return Object.assign(run, { usesBuilt: false, spends: true });
}

/**
 * Three seats, as seen from `me`: my value by the race evaluation, every rival's by the expert's own outlook, so that
 * the reading predicts rivals that choose the way the built-in bot does.
 */
function mixedEval(race: Evaluate, me: number): Evaluate {
  const run = (board: Board, mover: number, built: number, last: number, need: number): Values => {
    if (need === me) return race(board, mover, built, last, need);
    const values: number[] = [];
    const settled: number[] = [];
    let live = true;
    let mine: Values | null = null;
    if (need < 0) {
      mine = race(board, mover, built, last, me);
      live = mine.live;
    }
    for (let seat = 0; seat < board.seats; seat += 1) {
      if (seat === me && mine) {
        values.push(mine.values[me] as number);
        settled.push(mine.settled[me] as number);
      } else if (need < 0 || seat === need) {
        const o = outlook(board, seat, seat === last ? built : -1, seat !== last);
        values.push(o.value);
        settled.push(o.settled);
        live = o.live;
      } else {
        values.push(0);
        settled.push(0);
      }
    }
    return { values, settled, live };
  };
  return Object.assign(run, { usesBuilt: true, spends: true });
}

// ---- the expert's reading, with the evaluation plugged in ---------------------------------------------------------
interface Prospect {
  turn: Turn;
  board: Board;
  live: boolean;
  toll: number;
  /** The mover's value less its toll (ordering key). */
  value: number;
  /** Every seat's values at this child. */
  all: number[];
}

/**
 * The position after a move and a wall. The expert's readings keep the root seats' break flags (`spend` false, kept
 * for the parity of eval=expert); the race evaluation values a break in hand, so it marks a used one as spent.
 */
function shifted(board: Board, from: number, to: number, brk: number, wall: number, seat: number, spend: boolean): Board {
  const next = clone(board);
  if (brk >= 0) {
    next.walls[brk] = 0;
    if (spend) next.breaker[seat] = false;
  }
  next.cell[next.cell.indexOf(from)] = to;
  next.occupied[from] = 0;
  next.occupied[to] = 1;
  next.walls[wall] = 1;
  return next;
}

function prospects(board: Board, seat: number, evaluate: Evaluate): Prospect[] {
  const map = territory(board);
  const held = map.points[seat] as number;
  const sealed = map.points.reduce((sum, points) => sum + points, 0);
  const cost = Math.max(EXPERT.breakCost, EXPERT.breakOpen * (1 - sealed / TOTAL));
  const next = (seat + 1) % board.seats;
  const list: Prospect[] = [];
  for (const move of legalMoves(board, seat)) {
    for (const wall of openSides(board, move.to, move.brk)) {
      const child = shifted(board, move.from, move.to, move.brk, wall, seat, evaluate.spends);
      const { values, settled, live } = evaluate(child, next, wall, seat, seat);
      const toll =
        (move.brk >= 0 ? cost : 0) + (live ? Math.max(0, held - (settled[seat] as number)) * EXPERT.cutCost : 0);
      list.push({
        turn: { from: move.from, to: move.to, brk: move.brk, wall },
        board: child,
        live,
        toll,
        value: (values[seat] as number) - toll,
        all: values,
      });
    }
  }
  return list.sort((x, y) => y.value - x.value);
}

interface Ranked {
  turn: Turn;
  value: number;
}

const TIE = 1e-9;

/** Two seats: the expert's alpha-beta over the best `plies[d]` turns by the one-turn reading. */
function duelSearch(
  board: Board,
  seat: number,
  plies: readonly number[],
  evaluate: Evaluate,
  deadline: number,
  hard: number,
): Ranked[] {
  const n = board.seats;
  const ended = (at: Board, lastMover: number): number =>
    evaluate(at, (lastMover + 1) % n, -1, lastMover, seat).values[seat] as number;
  // a leaf (or an ended board) is read from the root seat's side, with no wall marked as just built
  const leafOf = (option: Prospect, mover: number): number =>
    evaluate.usesBuilt ? ended(option.board, mover) : (option.all[seat] as number);
  const read = (depth: number, turn: number, at: Board, low: number, high: number, lastMover: number): number => {
    if (depth === plies.length) return ended(at, lastMover);
    if (performance.now() > hard) return ended(at, lastMover); // out of time: the static reading
    const mover = (seat + turn) % n;
    const mine = mover === seat;
    const list = prospects(at, mover, evaluate).slice(0, plies[depth]);
    if (!list.length) return read(depth + 1, turn + 1, at, low, high, lastMover);
    let alpha = low;
    let beta = high;
    let best = mine ? -Infinity : Infinity;
    for (const option of list) {
      const value =
        option.live && depth + 1 < plies.length
          ? read(depth + 1, turn + 1, option.board, alpha, beta, mover)
          : leafOf(option, mover);
      if (mine) {
        best = Math.max(best, value - option.toll);
        alpha = Math.max(alpha, best);
      } else {
        best = Math.min(best, value);
        beta = Math.min(beta, best);
      }
      if (alpha >= beta) break;
    }
    return best;
  };
  let best = -Infinity;
  const ranked: Ranked[] = [];
  for (const prospect of prospects(board, seat, evaluate).slice(0, plies[0])) {
    if (ranked.length && performance.now() > deadline) break;
    const low = best === -Infinity ? -Infinity : best + prospect.toll - TIE;
    const value =
      (prospect.live && plies.length > 1
        ? read(1, 1, prospect.board, low, Infinity, seat)
        : leafOf(prospect, seat)) - prospect.toll;
    best = Math.max(best, value);
    ranked.push({ turn: prospect.turn, value });
  }
  return ranked;
}

/** Max^n (the three-seat board, or a duel with a modeled rival): every seat keeps the option best for its own value, less only its own toll. */
function maxnSearch(
  board: Board,
  seat: number,
  plies: readonly number[],
  evaluate: Evaluate,
  deadline: number,
  hard: number,
): Ranked[] {
  const n = board.seats;
  const leaf = (at: Board, last: number): number[] => evaluate(at, (last + 1) % n, -1, last, -1).values;
  const leafOf = (option: Prospect, mover: number): number[] =>
    evaluate.usesBuilt ? leaf(option.board, mover) : option.all;
  const read = (depth: number, turn: number, at: Board, last: number, here: number[]): number[] => {
    if (depth === plies.length || performance.now() > hard) return evaluate.usesBuilt ? leaf(at, last) : here;
    const mover = (seat + turn) % n;
    const list = prospects(at, mover, evaluate).slice(0, plies[depth]);
    if (!list.length) return read(depth + 1, turn + 1, at, last, here);
    let best: number[] | null = null;
    for (const option of list) {
      const values = (
        option.live && depth + 1 < plies.length
          ? read(depth + 1, turn + 1, option.board, mover, option.all)
          : leafOf(option, mover)
      ).slice();
      values[mover] = (values[mover] as number) - option.toll;
      if (!best || (values[mover] as number) > (best[mover] as number)) best = values;
    }
    return best as number[];
  };
  const ranked: Ranked[] = [];
  for (const prospect of prospects(board, seat, evaluate).slice(0, plies[0])) {
    if (ranked.length && performance.now() > deadline) break;
    const values = prospect.live && plies.length > 1 ? read(1, 1, prospect.board, seat, prospect.all) : leafOf(prospect, seat);
    ranked.push({ turn: prospect.turn, value: (values[seat] as number) - prospect.toll });
  }
  return ranked;
}

// ---- placement ------------------------------------------------------------------------------------------------------
function placed(board: Board, cell: number, kind: number): Board {
  const next = clone(board);
  const seat = board.setup[board.setupAt] as number;
  next.cell = [...next.cell, cell];
  next.owner = [...next.owner, seat];
  next.kind = [...next.kind, kind];
  next.occupied[cell] = 1;
  next.setupAt += 1;
  if (next.setupAt < next.setup.length) next.turn = next.setup[next.setupAt] as number;
  return next;
}

/** Placement by the evaluation: max^n over the coming placements, the best `widths[d]` by a one-placement reading. */
function placement(board: Board, evaluate: Evaluate, widths: readonly number[], deadline: number): Turn {
  const n = board.seats;
  const options = (at: Board): { turn: Turn; board: Board; all: number[] }[] => {
    const seat = at.setup[at.setupAt] as number;
    const list: { turn: Turn; board: Board; all: number[] }[] = [];
    for (const kind of setupKinds(at)) {
      for (let cell = 0; cell < TOTAL; cell += 1) {
        if (at.occupied[cell] === 1) continue;
        const child = placed(at, cell, kind);
        const all = evaluate(child, child.first, -1, seat, -1).values;
        list.push({ turn: { place: cell, kind }, board: child, all });
      }
    }
    return list.sort((x, y) => (y.all[seat] as number) - (x.all[seat] as number));
  };
  const read = (depth: number, at: Board, here: number[]): number[] => {
    if (depth >= widths.length || at.setupAt >= at.setup.length) return here;
    const mover = at.setup[at.setupAt] as number;
    let best: number[] | null = null;
    for (const option of options(at).slice(0, widths[depth])) {
      const values = read(depth + 1, option.board, option.all);
      if (!best || (values[mover] as number) > (best[mover] as number)) best = values;
    }
    return best as number[];
  };
  const seat = board.setup[board.setupAt] as number;
  let bestTurn: Turn | null = null;
  let bestValue = -Infinity;
  for (const option of options(board).slice(0, widths[0])) {
    if (bestTurn && performance.now() > deadline) break;
    const value = read(1, option.board, option.all)[seat] as number;
    if (value > bestValue) {
      bestValue = value;
      bestTurn = option.turn;
    }
  }
  void n;
  return bestTurn as Turn;
}

// ---- the strategy ---------------------------------------------------------------------------------------------------
export default function make(params: Record<string, string> = {}): WallStrategy {
  // w<name>=x sets a duel weight, t<name>=x a three-seat weight
  const w: RaceWeights = { ...RACE };
  const w3: RaceWeights = { ...RACE3 };
  for (const [key, value] of Object.entries(params)) {
    const name = key.slice(1) as keyof RaceWeights;
    if (key.startsWith('w') && name in w) w[name] = Number(value);
    if (key.startsWith('t') && name in w3) w3[name] = Number(value);
  }
  const plies = (params.plies ?? '8,5,4').split(',').map(Number);
  const plies3 = (params.plies3 ?? params.plies ?? '8,5,4').split(',').map(Number);
  // three seats: rivals read with the expert's outlook (opp=expert) or with the race evaluation (opp=race)
  const mixed = (params.opp ?? 'expert') === 'expert';
  // two seats: minimax on the race evaluation (default), or the rival read with the expert's outlook (dopp=expert)
  const duelModel = params.dopp === 'expert';
  const placePlies = (params.place ?? '8,4').split(',').map(Number);
  // soft limit: no new root move after it; hard limit: every reading still open returns its static value
  const share = Number(params.time ?? '0.8');
  const hardShare = Number(params.hard ?? String(Math.max(1.4, share * 1.75)));
  const useExpert = params.eval === 'expert';
  // distance: plain walking steps by default; `turn` = pawn turns (real moves, pawns block), `lex` = turns then steps
  const step = params.dist !== 'turn' && params.dist !== 'lex';
  const lex = params.dist === 'lex';
  const cap = Number(params.cap ?? '8');
  // stage=<walls>: two weight sets, early and late, picked once per decision from the walls on the board
  const stage = Number(params.stage ?? '0');
  let duelWeights = w;
  const evaluate = useExpert ? expertEval : raceEval(() => duelWeights, w3, params.cuts !== '0');
  return {
    name: 'race',
    decide(board: Board, context): Turn {
      try {
        return decide(board, context.seat, context.budgetMs, context.random);
      } catch {
        // never fault: any legal turn beats a random one picked by the arena
        return legalTurns(board)[0] as Turn;
      }
    },
  };
  function decide(board: Board, seat: number, budgetMs: number, random: () => number): Turn {
    const deadline = performance.now() + budgetMs * share;
    MODE.step = step;
    MODE.lex = lex;
    MODE.cap = cap;
    if (stage > 0) duelWeights = board.built < stage ? RACE_EARLY : RACE_LATE;
    if (board.phase === SETUP) {
      if (params.placer === 'expert') {
        const best = placements(board, seat)[0] as { cell: number };
        const kinds = setupKinds(board);
        return { place: best.cell, kind: kinds[Math.floor(random() * kinds.length)] as number };
      }
      return placement(board, evaluate, placePlies, deadline);
    }
    const hard = performance.now() + budgetMs * hardShare;
    const ranked =
      board.seats >= 3
        ? maxnSearch(board, seat, plies3, mixed && !useExpert ? mixedEval(evaluate, seat) : evaluate, deadline, hard)
        : duelModel && !useExpert
          ? maxnSearch(board, seat, plies, mixedEval(evaluate, seat), deadline, hard)
          : duelSearch(board, seat, plies, evaluate, deadline, hard);
    let best = ranked[0] as Ranked;
    for (const entry of ranked) if (entry.value > best.value) best = entry;
    return best.turn;
  }
}
