// The expert's three-turn reading (expert.ts `search`/`expertTurn`) on the fast rules: same turn order, same values,
// same ties, so it picks the same turn (checked by rollout.scratch/check3.ts) in about a tenth of the time.
// Used as an opponent model: the reply a strong reader would make.
import {
  EXPERT_W,
  MAXT,
  ROOT,
  doMove,
  genTurns,
  liveAfterVoronoi,
  rootInfo,
  sealedOf,
  standing,
  undoMove,
  voronoi,
  type Pos,
  type Weights,
  turnValue,
} from './rollout.fast.ts';

export const PLIES: readonly number[] = [8, 5, 4];
const TIE = 1e-9;

interface Option {
  t: number;
  value: number;
  toll: number;
  live: boolean;
}

const scratch = new Int32Array(MAXT);

/** All turns of `seat` with their one-turn values, best first (stable), the top `keep` of them. */
export function prospectsTop(pos: Pos, seat: number, keep: number, w: Weights = EXPERT_W): Option[] {
  const n = genTurns(pos, seat, scratch);
  if (n === 0) return [];
  rootInfo(pos, seat, w);
  const held = ROOT.held;
  const price = ROOT.price;
  const list: Option[] = [];
  for (let i = 0; i < n; i += 1) {
    const t = scratch[i] as number;
    const value = turnValue(pos, t, seat, held, price, w);
    list.push({ t, value, toll: 0, live: true });
  }
  // stable: equal values keep generation order
  const idx = list.map((_, i) => i).sort((a, b) => (list[b] as Option).value - (list[a] as Option).value || a - b);
  const top: Option[] = [];
  for (let j = 0; j < Math.min(keep, n); j += 1) {
    const o = list[idx[j] as number] as Option;
    // toll and live flag, as prospects computes them
    doMove(pos, o.t);
    voronoi(pos);
    o.live = liveAfterVoronoi(pos);
    const settled = sealedOf(seat);
    undoMove(pos, o.t);
    o.toll = ((((o.t >> 12) & 127) !== 0) ? price : 0) + (o.live ? Math.max(0, held - settled) * w.cutCost : 0);
    top.push(o);
  }
  return top;
}

/** The expert's reading of every root option, for a duel board: its value for `seat` (alpha-beta, as the engine). */
export function expertSearch(pos: Pos, seat: number, plies: readonly number[] = PLIES, w: Weights = EXPERT_W): { t: number; value: number }[] {
  const n = pos.seats;
  if (n !== 2) return ownLead(pos, seat, plies, w);
  const ended = (mine: boolean): number => standing(pos, seat, w, !mine);
  const read = (depth: number, turn: number, low: number, high: number, lastMine: boolean): number => {
    if (depth === plies.length) return ended(lastMine);
    const mover = (seat + turn) % n;
    const mine = mover === seat;
    const list = prospectsTop(pos, mover, plies[depth] as number, w);
    if (!list.length) return read(depth + 1, turn + 1, low, high, lastMine);
    let alpha = low;
    let beta = high;
    let best = mine ? -Infinity : Infinity;
    for (const option of list) {
      doMove(pos, option.t);
      const value = option.live ? read(depth + 1, turn + 1, alpha, beta, mine) : ended(mine);
      undoMove(pos, option.t);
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
  const out: { t: number; value: number }[] = [];
  for (const prospect of prospectsTop(pos, seat, plies[0] as number, w)) {
    const low = best === -Infinity ? -Infinity : best + prospect.toll - TIE;
    doMove(pos, prospect.t);
    const value = (prospect.live ? read(1, 1, low, Infinity, true) : ended(true)) - prospect.toll;
    undoMove(pos, prospect.t);
    best = Math.max(best, value);
    out.push({ t: prospect.t, value });
  }
  return out;
}

// Three seats: every seat keeps the option best for its own lead (max^n), less only its own toll.
function ownLead(pos: Pos, seat: number, plies: readonly number[], w: Weights): { t: number; value: number }[] {
  const n = pos.seats;
  const leaf = (last: number): number[] => {
    const v: number[] = [];
    for (let id = 0; id < n; id += 1) v.push(standing(pos, id, w, id !== last));
    return v;
  };
  const read = (depth: number, turn: number, last: number): number[] => {
    if (depth === plies.length) return leaf(last);
    const mover = (seat + turn) % n;
    const list = prospectsTop(pos, mover, plies[depth] as number, w);
    if (!list.length) return read(depth + 1, turn + 1, last);
    let best: number[] | null = null;
    for (const option of list) {
      doMove(pos, option.t);
      const values = option.live ? read(depth + 1, turn + 1, mover) : leaf(mover);
      undoMove(pos, option.t);
      values[mover] = (values[mover] as number) - option.toll;
      if (!best || (values[mover] as number) > (best[mover] as number)) best = values;
    }
    return best as number[];
  };
  return prospectsTop(pos, seat, plies[0] as number, w).map((prospect) => {
    doMove(pos, prospect.t);
    const values = prospect.live ? read(1, 1, seat) : leaf(seat);
    undoMove(pos, prospect.t);
    return { t: prospect.t, value: (values[seat] as number) - prospect.toll };
  });
}

/** The expert's move turn (packed) for the seat in turn. */
export function expertMove(pos: Pos, plies: readonly number[] = PLIES, w: Weights = EXPERT_W): number {
  const ranked = expertSearch(pos, pos.turn, plies, w);
  let best = -Infinity;
  for (const entry of ranked) best = Math.max(best, entry.value);
  for (const entry of ranked) if (entry.value >= best) return entry.t;
  return -1;
}
