// Family: game theory. A round's auction is a zero-sum matrix game (my bid × the rival's bid → who takes which
// point and who keeps how many coins). This entry solves that game approximately by regret matching over a reduced
// set of bids for both sides and DRAWS its bid from the resulting mixed strategy: it models no particular rival and
// cannot be predicted bid for bid. As marker it marks, of the `lines` best lines, the one with the best game value.
// Params: coin (shape points per coin of lead next round, default 40), iters (default 60), lines (default 3),
// k (play the k-th most likely bid / the k-th best line, for decision tables).
import { BID, legalBids, type Board, type Turn } from '../core.ts';
import { outcomes, payoff, rateLines } from '../eval.ts';
import type { GomokuStrategy } from '../lab.ts';

const GRID = new Set([1, 2, 3, 4, 6, 8, 10, 12, 14, 15]);
/** A reduced bid list: every point's bid on a coarse grid, plus every bid that spends all coins on a grid. */
function reduced(coins: number): number[][] {
  return legalBids(coins).filter((bid) => {
    const onGrid = bid.filter((coin) => GRID.has(coin)).length;
    const all = (bid[0] as number) + (bid[1] as number) + (bid[2] as number) === coins;
    return onGrid === 3 || (all && onGrid === 2);
  });
}

export interface Mixed {
  bids: number[][];
  weights: Float64Array;
  value: number;
}

/** Regret matching+ on the auction of the marked points, from the side of `colour`. */
export function solve(board: Board, colour: number, coin: number, iters: number): Mixed {
  const values = outcomes(board, colour);
  const coins = board.coins[colour] as number;
  const rivalCoins = board.coins[1 - colour] as number;
  const marker = board.selector === colour;
  const mine = reduced(coins);
  const theirs = reduced(rivalCoins);
  const n = mine.length;
  const m = theirs.length;
  const matrix = new Float64Array(n * m);
  for (let i = 0; i < n; i += 1) for (let j = 0; j < m; j += 1) matrix[i * m + j] = payoff(values, mine[i] as number[], theirs[j] as number[], marker, coins, rivalCoins, coin);
  const regretP = new Float64Array(n);
  const regretQ = new Float64Array(m);
  const sumP = new Float64Array(n);
  const sumQ = new Float64Array(m);
  const p = new Float64Array(n).fill(1 / n);
  const q = new Float64Array(m).fill(1 / m);
  const u = new Float64Array(n);
  const v = new Float64Array(m);
  for (let step = 1; step <= iters; step += 1) {
    u.fill(0);
    v.fill(0);
    for (let i = 0; i < n; i += 1) {
      const row = i * m;
      const weight = p[i] as number;
      let sum = 0;
      for (let j = 0; j < m; j += 1) {
        const cell = matrix[row + j] as number;
        sum += cell * (q[j] as number);
        if (weight > 0) v[j] = (v[j] as number) + cell * weight;
      }
      u[i] = sum;
    }
    let expected = 0;
    for (let i = 0; i < n; i += 1) expected += (p[i] as number) * (u[i] as number);
    let totalP = 0;
    for (let i = 0; i < n; i += 1) {
      regretP[i] = Math.max(0, (regretP[i] as number) + (u[i] as number) - expected);
      totalP += regretP[i] as number;
    }
    let totalQ = 0;
    for (let j = 0; j < m; j += 1) {
      regretQ[j] = Math.max(0, (regretQ[j] as number) + expected - (v[j] as number));
      totalQ += regretQ[j] as number;
    }
    for (let i = 0; i < n; i += 1) {
      p[i] = totalP > 0 ? (regretP[i] as number) / totalP : 1 / n;
      sumP[i] = (sumP[i] as number) + step * (p[i] as number);
    }
    for (let j = 0; j < m; j += 1) {
      q[j] = totalQ > 0 ? (regretQ[j] as number) / totalQ : 1 / m;
      sumQ[j] = (sumQ[j] as number) + step * (q[j] as number);
    }
  }
  const norm = (iters * (iters + 1)) / 2;
  let value = 0;
  for (let i = 0; i < n; i += 1) {
    sumP[i] = (sumP[i] as number) / norm;
    for (let j = 0; j < m; j += 1) value += (sumP[i] as number) * (matrix[i * m + j] as number) * ((sumQ[j] as number) / norm);
  }
  return { bids: mine, weights: sumP, value };
}

export default function mixer(params: Record<string, string>): GomokuStrategy {
  const coin = Number(params.coin ?? '40');
  const iters = Number(params.iters ?? '60');
  const lines = Number(params.lines ?? '3');
  const k = Number(params.k ?? '1');
  return {
    name: 'mixer',
    decide(board: Board, { seat, random }): Turn {
      if (board.phase !== BID) {
        const rated = rateLines(board, seat, Math.max(lines, k), (next) => solve(next, seat, coin, iters).value);
        return { line: (rated[Math.min(k, rated.length) - 1] as { line: number[] }).line };
      }
      const mixed = solve(board, seat, coin, iters);
      if (k > 1) {
        const order = mixed.bids.map((_, index) => index).sort((a, b) => (mixed.weights[b] as number) - (mixed.weights[a] as number));
        return { bid: mixed.bids[order[Math.min(k, order.length) - 1] as number] as number[] };
      }
      // draw from the mixed strategy, ignoring the thin tail that the short solve has not cleared yet
      const floor = 0.02;
      let total = 0;
      for (const weight of mixed.weights) if (weight >= floor) total += weight;
      // The draw uses the third number of the random source: the kit's `seeded(n)` starts near n × 0.00006, and
      // table.ts seeds option w of row i with 131·i + w + 1, so a first number would be almost the same for every
      // option of a row and would grow with the row. (The lab's own matches hash their seeds; this is for tables.)
      random();
      random();
      let roll = random() * total;
      for (const [index, weight] of mixed.weights.entries()) {
        if (weight < floor) continue;
        roll -= weight;
        if (roll <= 0) return { bid: mixed.bids[index] as number[] };
      }
      const best = mixed.weights.indexOf(Math.max(...mixed.weights));
      return { bid: mixed.bids[best] as number[] };
    },
  };
}
