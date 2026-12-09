// The bridge between the real engine (the referee) and the fast core (what strategies think with).
import engine, { type WallState } from '../../../packages/engine/src/games/boundary.ts';
import { isRejection } from '../../../packages/engine/src/types.ts';
import {
  CIRCLE,
  DONE,
  EDGES,
  EDGE_A,
  EDGE_B,
  MOVE,
  SETUP,
  SQUARE,
  TOTAL,
  edgeBetween,
  type Board,
  type Turn,
} from './core.ts';

export { engine };
export type { WallState };

/** Room seat index of a seat id (`p0` → 0). */
export const roomSeat = (id: string): number => Number(id.slice(1));

/** Seat ids still playing on the current board, in turn order: position i in the core is ids[i]. */
export const playingIds = (state: WallState): string[] =>
  state.seats.filter((seat) => !seat.left && seat.id !== state.survivor).map((seat) => seat.id);

const edgeOf = (wall: string): number => {
  const [a, b] = wall.split(':').map(Number) as [number, number];
  return edgeBetween(a, b);
};
export const wallOf = (edge: number): string =>
  `${String(EDGE_A[edge])}:${String(EDGE_B[edge])}`;

/** The current board as the core sees it. Only the setup, move and finished phases are read. */
export function toBoard(state: WallState): { board: Board; ids: string[] } {
  const ids = playingIds(state);
  const position = (id: string): number => ids.indexOf(id);
  const walls = new Uint8Array(EDGES);
  for (const wall of state.walls) walls[edgeOf(wall)] = 1;
  const occupied = new Uint8Array(TOTAL);
  for (const piece of state.pieces) occupied[piece.cell] = 1;
  const setup = state.setup.map(position);
  const board: Board = {
    walls,
    cell: state.pieces.map((piece) => piece.cell),
    owner: state.pieces.map((piece) => position(piece.id)),
    kind: state.pieces.map((piece) => (piece.kind === 'circle' ? CIRCLE : SQUARE)),
    occupied,
    seats: ids.length,
    breaker: ids.map((id) => state.seats.find((seat) => seat.id === id)?.breaker ?? false),
    phase: state.phase === 'setup' ? SETUP : state.phase === 'finished' ? DONE : MOVE,
    turn:
      state.phase === 'setup'
        ? (setup[state.index] ?? 0)
        : position(state.seats[state.index]?.id ?? ''),
    setup,
    setupAt: state.phase === 'setup' ? state.index : setup.length,
    duel: state.duel,
    lead: ids.map((id) => state.setup.indexOf(id)),
    first: setup[0] ?? 0,
    built: state.turns,
    result: null,
    trio: state.seats.length === 3,
  };
  return { board, ids };
}

/** The engine actions of a core turn. */
export function toActions(turn: Turn): Record<string, unknown>[] {
  if (turn.place !== undefined) {
    return [{ action: 'setup', kind: turn.kind === CIRCLE ? 'circle' : 'square', cell: turn.place }];
  }
  const brk = turn.brk ?? -1;
  return [
    { action: 'move', from: turn.from, to: turn.to, ...(brk >= 0 && { break: wallOf(brk) }) },
    { action: 'wall', edge: wallOf(turn.wall as number) },
  ];
}

/** Plays a core turn for the seat id through the engine; throws when the engine refuses it. */
export function act(state: WallState, id: string, turn: Turn): WallState {
  let next = state;
  for (const action of toActions(turn)) {
    const step = engine.act(next, roomSeat(id), action, next.dueAt ?? 0);
    if (isRejection(step)) throw new Error(`engine refused ${JSON.stringify(action)}: ${step.reason}`);
    next = step.state;
  }
  return next;
}

/** The seat id that must act now, or null when the game is over. */
export function actorId(state: WallState): string | null {
  if (state.phase === 'finished') return null;
  return state.phase === 'setup'
    ? (state.setup[state.index] ?? null)
    : (state.seats[state.index]?.id ?? null);
}
