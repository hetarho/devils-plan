// An experiment, not a contestant: a three-seat player that works against one rival instead of for itself. It
// measures how much being ganged up on costs (two of these against one normal player), and whether turning on
// whoever leads is good for the player doing it. Placements and one-on-one boards are played as the expert.
//   gang?target=next | prev      the seat after / before its own, fixed (two of them can share one victim)
//   gang?target=leader           whoever reaches most cells right now; when that is itself, it plays as the expert
//   &own=0.25                    how much its own outlook counts beside the target's (0 = pure spite)
//   &read=deep | line | one      deep: the expert's own three-turn reading (same widths), but a gang seat chooses
//                                by own·(its outlook) − (the target's outlook); with a fixed target the partner is
//                                read as a gang seat too. line: its best 8 turns are read two replies further along
//                                one line. one: no reading.
import type { Strategy } from '../../../kit.ts';
import { DONE, MOVE, after, legalTurns, type Board, type Turn } from '../core.ts';
import { EXPERT_PLIES, expertTurn, outlook, prospects } from '../expert.ts';

const WIDTH = 8;

export default (params: Record<string, string>): Strategy<Board, Turn> => {
  const mode = params.target ?? 'leader';
  const own = Number(params.own ?? '0.25');
  const reading = params.read ?? 'deep';
  const line = reading === 'line';

  // how good a position is for a seat that works against `target`
  const worth = (board: Board, seat: number, target: number): number => {
    if (board.phase === DONE && board.result) {
      const points = board.result.points;
      return (board.result.order[0] === target ? -200 : 100) + own * (points[seat] as number) - (points[target] as number);
    }
    return own * outlook(board, seat, -1, false).value - outlook(board, target, -1, false).value;
  };
  const spite = (board: Board, seat: number, target: number): { turn: Turn; next: Board; value: number }[] =>
    legalTurns(board)
      .map((turn) => {
        const next = after(board, turn);
        return { turn, next, value: worth(next, seat, target) };
      })
      .sort((x, y) => y.value - x.value);

  // The expert's three-seat reading with a different aim for the gang seats.
  const deep = (board: Board, seat: number, target: number, gang: readonly boolean[]): Turn => {
    const aim = (values: readonly number[], id: number): number =>
      gang[id] ? own * (values[id] as number) - (values[target] as number) : (values[id] as number);
    const leaf = (at: Board, last: number): number[] =>
      Array.from({ length: 3 }, (_, id) => outlook(at, id, -1, id !== last).value);
    const options = (at: Board, mover: number, width: number) => {
      const list = prospects(at, mover, true);
      if (!gang[mover]) return list.slice(0, width);
      return list
        .map((option) => ({ option, order: own * option.value - outlook(option.board, target, -1, true).value }))
        .sort((x, y) => y.order - x.order)
        .slice(0, width)
        .map((entry) => entry.option);
    };
    const read = (depth: number, turn: number, at: Board, last: number): number[] => {
      if (depth === EXPERT_PLIES.length) return leaf(at, last);
      const mover = (seat + turn) % 3;
      const list = options(at, mover, EXPERT_PLIES[depth] as number);
      if (!list.length) return read(depth + 1, turn + 1, at, last);
      let best: number[] | null = null;
      for (const option of list) {
        const values = (option.live ? read(depth + 1, turn + 1, option.board, mover) : leaf(option.board, mover)).slice();
        values[mover] = (values[mover] as number) - option.toll;
        if (!best || aim(values, mover) > aim(best, mover)) best = values;
      }
      return best as number[];
    };
    let best: Turn | null = null;
    let bestValue = -Infinity;
    for (const option of options(board, seat, EXPERT_PLIES[0] as number)) {
      const values = (option.live ? read(1, 1, option.board, seat) : leaf(option.board, seat)).slice();
      values[seat] = (values[seat] as number) - option.toll;
      const value = aim(values, seat);
      if (value > bestValue) {
        bestValue = value;
        best = option.turn;
      }
    }
    return best as Turn;
  };

  return {
    name: 'gang',
    decide(board, { seat, random }) {
      if (board.seats !== 3 || board.phase !== MOVE) return expertTurn(board, random);
      let target = (seat + (mode === 'prev' ? 2 : 1)) % 3;
      if (mode === 'leader') {
        const leads = [0, 1, 2].map((other) => outlook(board, other, -1, false).value);
        target = leads.indexOf(Math.max(...leads));
        if (target === seat) return expertTurn(board, random);
      }
      if (reading === 'deep') {
        // a fixed target is shared with the partner; a lone leader-hunter reads the others as normal players
        return deep(board, seat, target, [0, 1, 2].map((id) => (mode === 'leader' ? id === seat : id !== target)));
      }
      const first = spite(board, seat, target);
      if (!line) return (first[0] as { turn: Turn }).turn;
      let best = (first[0] as { turn: Turn }).turn;
      let bestValue = -Infinity;
      for (const candidate of first.slice(0, WIDTH)) {
        let at = candidate.next;
        for (let step = 0; step < 2 && at.phase === MOVE && at.turn !== seat; step += 1) {
          const mover = at.turn;
          const reply =
            mover !== target && mode !== 'leader'
              ? spite(at, mover, target)[0]?.turn
              : prospects(at, mover, true)[0]?.turn;
          if (!reply) break;
          at = after(at, reply);
        }
        const value = worth(at, seat, target);
        if (value > bestValue) {
          bestValue = value;
          best = candidate.turn;
        }
      }
      return best;
    },
  };
};
