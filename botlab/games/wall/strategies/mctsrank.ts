// The MCTS entrant's root moves by rank, for "the champion's best k turns" option sets:
//   mctsrank?k=2   plays the root move with the second most visits (ties: the better mean value)
// One search serves every rank of the same position (the ranking is kept for the last position searched in this
// process), so a chooser over k=1,2,3 costs one search, not three. Placements are the entrant's own.
// Not for two seats of one match: the search tree is shared by everything in the process.
import type { Strategy } from '../../../kit.ts';
import { SETUP, type Board, type Turn } from '../core.ts';
import { pack } from '../policy.ts';
import create, { DEFAULTS, decideMove, type Params } from './mcts.ts';
import { toTurn } from './mcts.fast.ts';

interface TreeView {
  first: ArrayLike<number>;
  count: ArrayLike<number>;
  cn: ArrayLike<number>;
  cw: ArrayLike<number>;
  turn: ArrayLike<number>;
}
const shared: { trees?: [TreeView, TreeView]; cur?: number; root?: number } = {};
let last: { key: string; turns: Turn[] } | null = null;

export default (params: Record<string, string>): Strategy<Board, Turn> => {
  const k = Math.max(1, Number(params.k ?? '1'));
  const P: Params = { ...DEFAULTS };
  for (const [key, value] of Object.entries(params)) if (key in P) (P as unknown as Record<string, number>)[key] = Number(value);
  const base = create(params);
  return {
    name: `mctsrank?k=${String(k)}`,
    decide(board, context) {
      if (board.phase === SETUP) return base.decide(board, context);
      const key = `${String(context.seat)}:${JSON.stringify(pack(board))}`;
      if (!last || last.key !== key) {
        const best = decideMove(board, context.seat, P, shared as never);
        const tree = shared.trees?.[shared.cur ?? 0];
        const root = shared.root;
        const turns: Turn[] = [];
        if (tree && root !== undefined) {
          const first = tree.first[root] as number;
          const edges = Array.from({ length: tree.count[root] as number }, (_, index) => first + index);
          const mean = (edge: number): number => (tree.cw[edge] as number) / Math.max(1, tree.cn[edge] as number);
          edges.sort((a, b) => (tree.cn[b] as number) - (tree.cn[a] as number) || mean(b) - mean(a));
          for (const edge of edges) turns.push(toTurn(tree.turn[edge] as number));
        }
        if (!turns.length) turns.push(best);
        last = { key, turns };
      }
      return last.turns[Math.min(k, last.turns.length) - 1] as Turn;
    },
  };
};
