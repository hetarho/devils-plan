// What an option list drawn from the MCTS bot's own search is worth, without asking any model:
//   mctsgate?share=0.5&max=3&pick=random   among the root moves with at least `share` of the most-visited move's
//   visits (at most `max`, best first), plays `first` (the bot's own move), a `random` one, or the `last`.
// `random` is a chooser that reads nothing; `last` is a chooser that is always wrong. If even those stay near the
// bot, the list is safe to hand to a model. `memo.report` says how often the list had more than one move.
// Search parameters (work, bk, ms…) pass through to mcts.ts. Placements are the bot's own.
import type { Strategy } from '../../../kit.ts';
import { SETUP, type Board, type Turn } from '../core.ts';
import create, { DEFAULTS, decideMove, type Params } from './mcts.ts';
import { toTurn } from './mcts.fast.ts';

interface TreeView {
  first: ArrayLike<number>;
  count: ArrayLike<number>;
  cn: ArrayLike<number>;
  cw: ArrayLike<number>;
  turn: ArrayLike<number>;
}

export default (params: Record<string, string>): Strategy<Board, Turn> => {
  const share = Number(params.share ?? '0.5');
  const max = Math.max(1, Number(params.max ?? '3'));
  const pick = params.pick ?? 'random';
  const P: Params = { ...DEFAULTS };
  for (const [key, value] of Object.entries(params)) if (key in P) (P as unknown as Record<string, number>)[key] = Number(value);
  const base = create(params);
  return {
    name: 'mctsgate',
    decide(board, context) {
      if (board.phase === SETUP) return base.decide(board, context);
      const memo = (context.memo.search ??= {}) as { trees?: [TreeView, TreeView]; cur?: number; root?: number };
      const report = (context.memo.report ??= { turns: 0, listed: 0, several: 0 }) as { turns: number; listed: number; several: number };
      const best = decideMove(board, context.seat, P, memo as never);
      const tree = memo.trees?.[memo.cur ?? 0];
      const root = memo.root;
      const list: Turn[] = [];
      if (tree && root !== undefined) {
        const first = tree.first[root] as number;
        const edges = Array.from({ length: tree.count[root] as number }, (_, index) => first + index);
        const mean = (edge: number): number => (tree.cw[edge] as number) / Math.max(1, tree.cn[edge] as number);
        edges.sort((a, b) => (tree.cn[b] as number) - (tree.cn[a] as number) || mean(b) - mean(a));
        const top = tree.cn[edges[0] as number] as number;
        for (const edge of edges.slice(0, max)) {
          if ((tree.cn[edge] as number) >= share * top && (tree.cn[edge] as number) > 0) list.push(toTurn(tree.turn[edge] as number));
        }
      }
      if (!list.length) list.push(best);
      report.turns += 1;
      report.listed += list.length;
      if (list.length > 1) report.several += 1;
      const at = pick === 'first' ? 0 : pick === 'last' ? list.length - 1 : Math.floor(context.random() * list.length);
      return list[at] as Turn;
    },
  };
};
