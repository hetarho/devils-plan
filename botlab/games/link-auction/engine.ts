// The bridge between the real engine (the referee) and the fast core (what strategies think with).
import engine, { gomokuOptions, type GomokuState } from '../../../packages/engine/src/games/link-auction.ts';
import { isRejection } from '../../../packages/engine/src/types.ts';
import { BID, DONE, EMPTY, FIELDS, TARGET, type Board, type Turn } from './core.ts';

export { engine, gomokuOptions };
export type { GomokuState };

/** Room seat index of a seat id (`p0` → 0). */
export const roomSeat = (id: string): number => Number(id.slice(1));
/** The colour (index in the engine's seat order, the core's seat) of a room seat. */
export const colourOf = (state: GomokuState, room: number): number => state.seats.findIndex((seat) => roomSeat(seat.id) === room);

/**
 * The engine state as the core sees it, for `colour` to decide (default: the marker). No bid is ever copied: a
 * strategy sees exactly what the engine's `view` gives a seat (board, marks, the round, both seats' coins: the
 * rival's coins follow from public history, the view only leaves them out).
 */
export function toBoard(state: GomokuState, colour = state.selector): Board {
  const cells = new Int8Array(FIELDS);
  for (let cell = 0; cell < FIELDS; cell += 1) cells[cell] = state.board[cell] ?? EMPTY;
  return {
    cells,
    coins: state.seats.map((seat) => seat.coins),
    selector: state.selector,
    phase: state.phase === 'target' ? TARGET : state.phase === 'bid' ? BID : DONE,
    round: state.round,
    marks: state.marks.slice(),
    turn: state.phase === 'target' ? state.selector : colour,
    winners: state.result ? state.result.winners.map((id) => state.seats.findIndex((seat) => seat.id === id)) : null,
    reason: state.result?.reason ?? '',
  };
}

export const toAction = (turn: Turn): Record<string, unknown> =>
  turn.line ? { action: 'target', start: turn.line[0], end: turn.line[2] } : { action: 'bid', coins: turn.bid };

/** Plays one core turn for a colour through the engine; throws when the engine refuses it. */
export function act(state: GomokuState, colour: number, turn: Turn): GomokuState {
  const seat = state.seats[colour];
  if (!seat) throw new Error(`no colour ${String(colour)}`);
  const action = toAction(turn);
  const step = engine.act(state, roomSeat(seat.id), action, 0);
  if (isRejection(step)) throw new Error(`engine refused ${JSON.stringify(action)}: ${step.reason}`);
  return step.state;
}

/** Whether the engine accepts the action (the state is not changed). */
export const accepts = (state: GomokuState, colour: number, turn: Turn): boolean =>
  !isRejection(engine.act(state, roomSeat((state.seats[colour] as GomokuState['seats'][number]).id), toAction(turn), 0));

/**
 * Lets the engine's own bots act: every computer seat that is due plays (its target, its bid), people are never
 * timed out (the clock stops one millisecond short of the turn limit).
 */
export function advance(state: GomokuState): GomokuState {
  if (state.dueAt === undefined) return state;
  return engine.advance(state, state.dueAt - 1).state;
}
