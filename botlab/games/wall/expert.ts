// The engine's `expert` bot (GAMES-14) ported onto the fast core, value for value and tie for tie, so that it can serve
// as a rollout policy, an opponent model and the base of stance variants. expert.check.ts proves it picks the engine's
// own move on seeded games. Readings keep the engine's quirks: the root seats' break flags are used at every depth,
// and stuck seats are not skipped inside a reading.
import {
  EDGE,
  EDGE_A,
  EDGE_B,
  NEIGHBOR,
  SETUP,
  SIZE,
  TOTAL,
  clone,
  influence,
  legalMoves,
  openSides,
  setupKinds,
  territory,
  type Board,
  type Turn,
} from './core.ts';

export interface Weights {
  /** A break's floor price and its price on an open board, in cells of lead. */
  breakCost: number;
  breakOpen: number;
  /** Penalty for a wall built inside the seat's own reach; half of it is the bonus for one inside a rival's. */
  clutter: number;
  /** Penalty per open edge between the seat's reach and anything else. */
  openBorder: number;
  /** A board that ends won, and the cost of one a rival's reply ends lost. */
  decided: number;
  /** Ending a board the seat trails, against playing on for the same margin. */
  closing: number;
  /** Each settled cell of its own a move gives up. */
  cutCost: number;
}

export const EXPERT: Weights = {
  breakCost: 2.5,
  breakOpen: 12,
  clutter: 0.8,
  openBorder: 0.6,
  decided: 60,
  closing: 0.5,
  cutCost: 100,
};
export const EXPERT_PLIES: readonly number[] = [8, 5, 4];
const TIE = 1e-9;

export interface Outlook {
  value: number;
  settled: number;
  live: boolean;
}

const lead = (values: readonly number[], mine: number): number => {
  let best = -Infinity;
  for (let seat = 0; seat < values.length; seat += 1) {
    if (seat !== mine && (values[seat] as number) > best) best = values[seat] as number;
  }
  return (values[mine] as number) - best;
};

/** A seat's standing on a board, in cells of lead. `built` is the wall just built (or -1); `reply` marks a rival's move. */
export function outlook(
  board: Board,
  mine: number,
  built: number,
  reply: boolean,
  w: Weights = EXPERT,
): Outlook {
  const map = territory(board);
  const settled = map.points[mine] as number;
  if (!map.contested) {
    const margin = lead(
      map.points.map((points, seat) => points + (map.biggest[seat] as number) / 100),
      mine,
    );
    return {
      value:
        margin + (margin > 0 ? w.decided : margin === 0 ? w.decided / 2 : reply ? -w.decided : w.closing),
      settled,
      live: false,
    };
  }
  const { owner, counts } = influence(board);
  const a = built >= 0 ? (owner[EDGE_A[built] as number] as number) : -1;
  const b = built >= 0 ? (owner[EDGE_B[built] as number] as number) : -1;
  let gaps = 0;
  for (let cell = 0; cell < TOTAL; cell += 1) {
    if (owner[cell] !== mine) continue;
    for (let d = 0; d < 4; d += 1) {
      const other = NEIGHBOR[cell * 4 + d] as number;
      if (other >= 0 && board.walls[EDGE[cell * 4 + d] as number] !== 1 && owner[other] !== mine)
        gaps += 1;
    }
  }
  return {
    value:
      lead(counts, mine) -
      gaps * w.openBorder +
      (a !== b ? 0 : a === mine ? -w.clutter : a >= 0 ? w.clutter / 2 : 0),
    settled,
    live: true,
  };
}

export interface Prospect {
  turn: Turn;
  board: Board;
  live: boolean;
  toll: number;
  value: number;
}

/** The position after a move and a wall, without turn bookkeeping: readings keep the root's break flags. */
export function shifted(board: Board, from: number, to: number, brk: number, wall: number): Board {
  const next = clone(board);
  if (brk >= 0) next.walls[brk] = 0;
  next.cell[next.cell.indexOf(from)] = to;
  next.occupied[from] = 0;
  next.occupied[to] = 1;
  next.walls[wall] = 1;
  return next;
}

/** Every move and wall of a seat, best first by the one-turn reading. `priced` uses the open-board break price. */
export function prospects(board: Board, seat: number, priced: boolean, w: Weights = EXPERT): Prospect[] {
  const map = territory(board);
  const held = map.points[seat] as number;
  const sealed = map.points.reduce((sum, points) => sum + points, 0);
  const cost = priced ? Math.max(w.breakCost, w.breakOpen * (1 - sealed / TOTAL)) : w.breakCost;
  const list: Prospect[] = [];
  for (const move of legalMoves(board, seat)) {
    for (const wall of openSides(board, move.to, move.brk)) {
      const next = shifted(board, move.from, move.to, move.brk, wall);
      const { value, settled, live } = outlook(next, seat, wall, false, w);
      const toll = (move.brk >= 0 ? cost : 0) + (live ? Math.max(0, held - settled) * w.cutCost : 0);
      list.push({
        turn: { from: move.from, to: move.to, brk: move.brk, wall },
        board: next,
        live,
        toll,
        value: value - toll,
      });
    }
  }
  return list.sort((x, y) => y.value - x.value);
}

export interface Ranked {
  turn: Turn;
  value: number;
  prospect: Prospect;
}

// Three or more seats: every seat keeps the option best for its own lead (max^n), less only its own toll.
function ownLead(board: Board, seat: number, plies: readonly number[], w: Weights): Ranked[] {
  const n = board.seats;
  const leaf = (at: Board, last: number): number[] =>
    Array.from({ length: n }, (_, id) => outlook(at, id, -1, id !== last, w).value);
  const read = (depth: number, turn: number, at: Board, last: number): number[] => {
    if (depth === plies.length) return leaf(at, last);
    const mover = (seat + turn) % n;
    const list = prospects(at, mover, true, w).slice(0, plies[depth]);
    if (!list.length) return read(depth + 1, turn + 1, at, last);
    let best: number[] | null = null;
    for (const option of list) {
      const values = (
        option.live ? read(depth + 1, turn + 1, option.board, mover) : leaf(option.board, mover)
      ).slice();
      values[mover] = (values[mover] as number) - option.toll;
      if (!best || (values[mover] as number) > (best[mover] as number)) best = values;
    }
    return best as number[];
  };
  return prospects(board, seat, true, w)
    .slice(0, plies[0])
    .map((prospect) => {
      const values = prospect.live
        ? read(1, 1, prospect.board, seat)
        : leaf(prospect.board, seat);
      return { turn: prospect.turn, value: (values[seat] as number) - prospect.toll, prospect };
    });
}

/**
 * The engine's three-turn reading. Roots stay in one-turn order. `exact` gives every root its exact value; otherwise a
 * root that cannot reach the best so far keeps only a bound below it (as the bot's own turn does).
 */
export function search(
  board: Board,
  seat: number,
  plies: readonly number[] = EXPERT_PLIES,
  exact = false,
  w: Weights = EXPERT,
): Ranked[] {
  if (board.seats >= 3) return ownLead(board, seat, plies, w);
  const n = board.seats;
  const ended = (at: Board, mine: boolean): number => outlook(at, seat, -1, !mine, w).value;
  const read = (
    depth: number,
    turn: number,
    at: Board,
    low: number,
    high: number,
    lastMine: boolean,
  ): number => {
    if (depth === plies.length) return ended(at, lastMine);
    const mover = (seat + turn) % n;
    const mine = mover === seat;
    const list = prospects(at, mover, true, w).slice(0, plies[depth]);
    if (!list.length) return read(depth + 1, turn + 1, at, low, high, lastMine);
    let alpha = low;
    let beta = high;
    let best = mine ? -Infinity : Infinity;
    for (const option of list) {
      const value = option.live
        ? read(depth + 1, turn + 1, option.board, alpha, beta, mine)
        : ended(option.board, mine);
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
  return prospects(board, seat, true, w)
    .slice(0, plies[0])
    .map((prospect) => {
      const low = exact || best === -Infinity ? -Infinity : best + prospect.toll - TIE;
      const value =
        (prospect.live
          ? read(1, 1, prospect.board, low, Infinity, true)
          : ended(prospect.board, true)) - prospect.toll;
      best = Math.max(best, value);
      return { turn: prospect.turn, value, prospect };
    });
}

/** The `expert` placement value of a pawn on an open cell. */
export function placementValue(board: Board, seat: number, cell: number): number {
  const next = clone(board);
  next.cell = [...next.cell, cell];
  next.owner = [...next.owner, seat];
  next.kind = [...next.kind, 0];
  const { counts } = influence(next);
  let rival = 0;
  for (let other = 0; other < counts.length; other += 1) {
    if (other !== seat && (counts[other] as number) > rival) rival = counts[other] as number;
  }
  const offset = Math.abs((cell % SIZE) - 3) + Math.abs(Math.floor(cell / SIZE) - 3);
  return (counts[seat] as number) - rival - offset / 10;
}

/** Open cells, best first by placement value. */
export function placements(board: Board, seat: number): { cell: number; value: number }[] {
  const list: { cell: number; value: number }[] = [];
  for (let cell = 0; cell < TOTAL; cell += 1) {
    if (board.occupied[cell] !== 1) list.push({ cell, value: placementValue(board, seat, cell) });
  }
  return list.sort((x, y) => y.value - x.value);
}

/**
 * The expert's decision. A move turn is the engine's own choice. A placement draws from the best two cells and the
 * allowed kinds with `random` (the engine draws them from the game's RNG, which a strategy does not see).
 */
export function expertTurn(
  board: Board,
  random: () => number = Math.random,
  plies: readonly number[] = EXPERT_PLIES,
  w: Weights = EXPERT,
): Turn {
  const seat = board.turn;
  if (board.phase === SETUP) {
    const kinds = setupKinds(board);
    const pool = placements(board, seat).slice(0, 2);
    return {
      kind: kinds[Math.floor(random() * kinds.length)] as number,
      place: (pool[Math.floor(random() * pool.length)] as { cell: number }).cell,
    };
  }
  const ranked = search(board, seat, plies, false, w);
  let best = -Infinity;
  for (const entry of ranked) best = Math.max(best, entry.value);
  return (ranked.find((entry) => entry.value >= best) as Ranked).turn;
}
