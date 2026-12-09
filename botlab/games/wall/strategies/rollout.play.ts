// Playout policies on the fast rules (rollout.fast.ts): noisy greedy by the expert's one-turn reading.
import { DONE } from '../core.ts';
import {
  EXPERT_W,
  MAXT,
  ROOT,
  SHARED,
  VREACH,
  apply,
  copyPos,
  genTurns,
  newPos,
  popcount2,
  rootInfo,
  standing,
  turnValue,
  type Pos,
  type Weights,
} from './rollout.fast.ts';

export { EXPERT_W, type Weights };

export interface Policy {
  /** Turns sampled and read per step (0 = read every turn). */
  k: number;
  /** Chance of a uniformly random turn instead. */
  eps: number;
  /** Gumbel noise scale added to each turn's value (softmax sampling at this temperature); 0 = none. */
  temp: number;
  /** Stop a duel playout once one side has sealed more than the other can still reach. */
  cut: boolean;
  /** Plies after which a playout stops and is judged by the static reading (0 = play to the end). */
  depth: number;
  w: Weights;
}

export const DEFAULT_POLICY: Policy = { k: 0, eps: 0, temp: 1, cut: true, depth: 0, w: EXPERT_W };

const buf = new Int32Array(MAXT);
// Gumbel noise from a table (log is slow); 4096 quantiles of the standard Gumbel distribution.
const GUMBEL = new Float64Array(4096);
for (let i = 0; i < 4096; i += 1) GUMBEL[i] = -Math.log(-Math.log((i + 0.5) / 4096));

/** One policy turn for the seat in turn (packed), or -1 if the seat has none. */
export function policyTurn(pos: Pos, policy: Policy, random: () => number): number {
  const seat = pos.turn;
  const n = genTurns(pos, seat, buf);
  if (n === 0) return -1;
  if (policy.eps > 0 && random() < policy.eps) return buf[Math.floor(random() * n)] as number;
  const w = policy.w;
  rootInfo(pos, seat, w);
  const held = ROOT.held;
  const price = ROOT.price;
  const temp = policy.temp;
  let best = -1e18;
  let pick = -1;
  const sampled = policy.k > 0 && policy.k < n;
  const count = sampled ? policy.k : n;
  for (let i = 0; i < count; i += 1) {
    const t = (sampled ? buf[Math.floor(random() * n)] : buf[i]) as number;
    let v = turnValue(pos, t, seat, held, price, w);
    if (temp > 0) v += temp * (GUMBEL[(random() * 4096) | 0] as number);
    else v += random() * 1e-6;
    if (v > best) {
      best = v;
      pick = t;
    }
  }
  return pick;
}

let sealedA = 0;
let sealedB = 0;
let openCells = 0;
/** After `apply` (Voronoi arrays are fresh): the seat a duel is already decided for, or -1. */
function decided(): number {
  const sl = SHARED[0] as number;
  const sh = SHARED[1] as number;
  const a = popcount2((VREACH[0] as number) & ~sl, (VREACH[1] as number) & ~sh);
  const b = popcount2((VREACH[2] as number) & ~sl, (VREACH[3] as number) & ~sh);
  const open = popcount2(sl, sh);
  sealedA = a;
  sealedB = b;
  openCells = open;
  if (a > b + open) return 0;
  if (b > a + open) return 1;
  return -1;
}

export interface Outcome {
  /** Final (or estimated) points per seat and the order, best first (order[0] = -1: a drawn duel). */
  points: number[];
  order: number[];
  plies: number;
  /** True when the playout stopped at `depth` and `value` holds the static reading for `me`. */
  stopped: boolean;
  value: number;
}

const sim = newPos();
const result: Outcome = { points: [0, 0, 0], order: [0, 1, 2], plies: 0, stopped: false, value: 0 };

/** Plays from `root` with the policy (to the end, or `depth` plies). Returns a shared Outcome: copy what you keep. */
export function playout(root: Pos, policy: Policy, random: () => number, me: number): Outcome {
  copyPos(sim, root);
  let plies = 0;
  const duel = sim.seats === 2;
  result.stopped = false;
  while (sim.phase !== DONE) {
    if (policy.depth > 0 && plies >= policy.depth) {
      result.stopped = true;
      result.value = standing(sim, me, policy.w, sim.turn !== me);
      result.plies = plies;
      return result;
    }
    const t = policyTurn(sim, policy, random);
    if (t < 0) throw new Error('no turn in a live position');
    apply(sim, t);
    plies += 1;
    if (duel && policy.cut && sim.phase !== DONE) {
      const w = decided();
      if (w >= 0) {
        result.order[0] = w;
        result.order[1] = 1 - w;
        result.points[0] = sealedA + openCells / 2;
        result.points[1] = sealedB + openCells / 2;
        result.plies = plies;
        return result;
      }
    }
  }
  for (let s = 0; s < sim.seats; s += 1) {
    result.points[s] = sim.points[s] as number;
    result.order[s] = sim.order[s] as number;
  }
  if (duel && sim.points[0] === sim.points[1] && sim.biggest[0] === sim.biggest[1]) result.order[0] = -1;
  result.plies = plies;
  return result;
}
