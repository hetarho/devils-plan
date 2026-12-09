// Scratch rivals for robustness checks: expert variants that are not the exact engine expert.
//   x:rivals?kind=wide | weights | greedy | noisy
import { SETUP, setupKinds, legalTurns, type Board, type Turn } from '../../core.ts';
import { EXPERT, expertTurn, placements, prospects } from '../../expert.ts';
import type { Random } from '../../../../kit/types.ts';

export default (params: Record<string, string>) => {
  const kind = params.kind ?? 'wide';
  return {
    name: `rival-${kind}`,
    decide(board: Board, ctx: { random: Random }): Turn {
      if (board.phase === SETUP) return expertTurn(board, ctx.random);
      if (kind === 'wide') return expertTurn(board, ctx.random, [12, 6, 4]);
      if (kind === 'weights') return expertTurn(board, ctx.random, [8, 5, 4], { ...EXPERT, openBorder: 0.3, clutter: 0.4, breakOpen: 8 });
      if (kind === 'greedy') return (prospects(board, board.turn, true)[0] as { turn: Turn }).turn;
      if (kind === 'noisy') {
        // expert, but 25% of the time its second-best one-turn choice
        if (ctx.random() < 0.25) {
          const list = prospects(board, board.turn, true);
          return ((list[1] ?? list[0]) as { turn: Turn }).turn;
        }
        return expertTurn(board, ctx.random);
      }
      const turns = legalTurns(board);
      void setupKinds; void placements;
      return turns[0] as Turn;
    },
  };
};
