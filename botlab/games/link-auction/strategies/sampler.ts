// Family: Monte Carlo over the rival's secret bid. It does not predict one bid: it draws `n` plausible rival bids
// (the built-in bot's plan with its budget scaled and swung, a few all-on-one-point bids, a few random ones), rates
// every legal bid of its own by its mean payoff against them, and plays the best. As marker it marks, of the `lines`
// best lines, the one whose auction has the best such value.
// Params: coin (shape points per coin of lead next round, default 40: lower bids bolder, higher more cautious),
// n (default 24), lines (default 4), k (play the k-th best turn, for decision tables).
import type { Random } from '../../../kit.ts';
import { BID, legalBids, type Board, type Turn } from '../core.ts';
import { rateBids, rateLines } from '../eval.ts';
import { LEVELS, bidPlan, drawFrom, stakes, type Level } from '../expert.ts';
import type { GomokuStrategy } from '../lab.ts';

const EXPERT = LEVELS.expert as Level;

/** Plausible bids of `colour` on the marked points, as the other seat may guess them. */
export function guesses(board: Board, colour: number, count: number, random: Random): number[][] {
  const draw = drawFrom(random);
  const coins = board.coins[colour] as number;
  const all = legalBids(coins);
  const rated = stakes(board, colour, 1);
  const top = rated.indexOf(Math.max(...rated));
  const list: number[][] = [bidPlan(board, colour, EXPERT, draw)];
  while (list.length < count) {
    const roll = random();
    if (roll < 0.1) list.push(all[Math.floor(random() * all.length)] as number[]);
    else if (roll < 0.25) {
      // everything it can spare on its top point, less a little
      const bid = [1, 1, 1];
      bid[top] = Math.max(1, coins - 2 - draw(0, 3));
      list.push(bid);
    } else list.push(bidPlan(board, colour, { ...EXPERT, rival: random() < 0.5 ? 1 : 0.7, swing: 2, spend: 0.5 + random() * 1.1 }, draw));
  }
  return list;
}

export default function sampler(params: Record<string, string>): GomokuStrategy {
  const coin = Number(params.coin ?? '40');
  const n = Number(params.n ?? '24');
  const lines = Number(params.lines ?? '4');
  const k = Number(params.k ?? '1');
  return {
    name: 'sampler',
    decide(board: Board, { seat, random }): Turn {
      if (board.phase === BID) {
        const rated = rateBids(board, seat, guesses(board, 1 - seat, n, random), coin);
        return { bid: (rated[Math.min(k, rated.length) - 1] as { bid: number[] }).bid };
      }
      const rated = rateLines(board, seat, Math.max(lines, k), (next) => (rateBids(next, seat, guesses(next, 1 - seat, n, random), coin)[0] as { value: number }).value);
      return { line: (rated[Math.min(k, rated.length) - 1] as { line: number[] }).line };
    },
  };
}
