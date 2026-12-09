// The contest's champion (2026-12-09): two entrants joined by the kind of board.
//   - one-on-one boards (a two-player game, and the second board of a three-player game): `mcts`
//   - the three-seat first board: `deep`
// Measured in results/README.md. Parameters are passed to both (`champion?ms=60` lowers both time targets).
import type { Strategy } from '../../../kit.ts';
import type { Board, Turn } from '../core.ts';
import deep from './deep.ts';
import mcts from './mcts.ts';

type Maker = (params: Record<string, string>) => Strategy<Board, Turn>;

export default (params: Record<string, string>): Strategy<Board, Turn> => {
  const trio = (deep as unknown as Maker)(params);
  const duel = (mcts as unknown as Maker)(params);
  return {
    name: 'champion',
    decide(board, context) {
      const three = board.seats === 3;
      const memo = (context.memo[three ? 'trio' : 'duel'] ??= {}) as Record<string, unknown>;
      return (three ? trio : duel).decide(board, { ...context, memo });
    },
  };
};
