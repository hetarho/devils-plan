// Template strategy: no reading ahead. Marks the line with the best "my shape − the rival's shape" over its three
// points. Bids half of its spare coins in proportion to what each point is worth to both sides, and all of them
// when a marked point can end the game now. Copy this file to start.
import { BID, type Board, type Turn } from '../core.ts';
import { shortlist } from '../eval.ts';
import { FIVE, stakes } from '../expert.ts';
import type { GomokuStrategy } from '../lab.ts';

const strategy: GomokuStrategy = {
  name: 'greedy',
  decide(board: Board, { seat }): Turn {
    if (board.phase !== BID) return { line: shortlist(board, seat, 1)[0] as number[] };
    const worth = stakes(board, seat, 1);
    const top = Math.max(...worth);
    const urgent = top >= FIVE / 9;
    const spare = (board.coins[seat] as number) - 3;
    const budget = urgent ? spare : Math.floor(spare / 2);
    const weights = worth.map((value) => (urgent && value < top / 4 ? 0 : value + 1));
    const total = weights.reduce((sum, value) => sum + value, 0);
    return { bid: weights.map((value) => 1 + Math.floor((budget * value) / total)) };
  },
};
export default strategy;
