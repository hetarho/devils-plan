// The dashboard's demo of Wall Go (the kit's report.ts embeds this file when a lab has one). The page plays the whole
// product game through the engine itself, as every measured match does, so the engine's own levels can sit at the
// table beside the lab's strategies: an `engine:<level>` seat is moved by the engine, any other seat is asked for a
// core turn on the current board. Seats here are the seats at the table (0, 1, 2), whichever board is being played.
import { clone, edgeBetween, legalTurns, type Board, type Turn } from './core.ts';
import { act, actorId, engine, roomSeat, toBoard, type WallState } from './engine.ts';
import wall from './model.ts';
import { resolve, type Resolving } from './players.ts';
import * as boardView from './view.ts';

export interface DemoState {
  engine: WallState;
  /** The board being played, as the core sees it, and the seat id of each of its positions. */
  board: Board;
  ids: string[];
}

/** The table sizes the page offers. */
export const seats = [2, 3];

function refresh(state: DemoState): void {
  const { board, ids } = toBoard(state.engine);
  state.board = board;
  state.ids = ids;
}

/** A new game; `specs` names who sits where (`@me` is the reader). */
export function start(specs: readonly string[], random: () => number): DemoState {
  const infos = specs.map((spec, index) =>
    spec.startsWith('engine:')
      ? { name: `p${String(index)}`, bot: true, botDifficulty: spec.slice(7) as never }
      : { name: `p${String(index)}`, bot: false },
  );
  const state = { engine: engine.create({}, Math.floor(random() * 2 ** 31), infos, 0).state } as DemoState;
  refresh(state);
  return state;
}

const seatOf =
  (state: DemoState) =>
  (position: number): number =>
    roomSeat(state.ids[position] ?? 'p0');

export const model = {
  over: (state: DemoState): boolean => state.engine.phase === 'finished',
  turn: (state: DemoState): number => roomSeat(actorId(state.engine) ?? 'p0'),
  legal: (state: DemoState): Turn[] => legalTurns(state.board),
  key: wall.key,
  play(state: DemoState, turn: Turn): void {
    state.engine = act(state.engine, actorId(state.engine) as string, turn);
    refresh(state);
  },
  utility(state: DemoState, seat: number): number {
    const winners = state.engine.result?.winners ?? [];
    if (!winners.includes(`p${String(seat)}`)) return winners.length ? 0 : 0.5;
    return winners.length > 1 ? 0.5 : 1;
  },
  card: { turn: (state: DemoState, turn: Turn): string => wall.card.turn(state.board, turn) },
};

/** Strategies are handed their own copy of the board inside `player`, so the page passes the state as it is. */
export const seen = (_: unknown, state: DemoState): DemoState => state;

/** What the engine's bot just did, read off the two positions. */
function told(before: DemoState, after: WallState): string {
  if (after.round !== before.engine.round || after.phase === 'finished') return 'played the last turn of the board';
  let turn: Turn;
  if (after.pieces.length > before.engine.pieces.length) {
    const pawn = after.pieces[after.pieces.length - 1];
    if (!pawn) return 'played its turn';
    turn = { place: pawn.cell, kind: pawn.kind === 'circle' ? 1 : 0 };
  } else {
    const at = after.pieces.findIndex((pawn, index) => pawn.cell !== before.engine.pieces[index]?.cell);
    const from = before.engine.pieces[at]?.cell;
    const to = after.pieces[at]?.cell;
    const built = after.walls[after.walls.length - 1];
    if (from === undefined || to === undefined || built === undefined) return 'played its turn';
    const edge = (wallText: string): number => {
      const [a, b] = wallText.split(':').map(Number) as [number, number];
      return edgeBetween(a, b);
    };
    const broken = before.engine.walls.find((entry) => !after.walls.includes(entry));
    turn = { from, to, brk: broken === undefined ? -1 : edge(broken), wall: edge(built) };
  }
  const key = wall.key(turn);
  const legal = legalTurns(before.board).find((option) => wall.key(option) === key);
  return legal ? wall.card.turn(before.board, legal) : 'played its turn';
}

/** A seat's player: the engine's own bot for `engine:<level>`, anything players.ts knows otherwise. */
export async function player(spec: string, options: Resolving = {}): Promise<unknown> {
  if (spec.startsWith('engine:')) {
    return {
      name: spec,
      move(state: DemoState): string {
        const before: DemoState = { engine: state.engine, board: state.board, ids: state.ids };
        do {
          const due = state.engine.dueAt;
          if (due === null) throw new Error('no deadline for an engine seat');
          state.engine = engine.advance(state.engine, due).state;
        } while (state.engine.phase === 'wall');
        refresh(state);
        return told(before, state.engine);
      },
    };
  }
  const inner = await resolve(spec, options);
  return {
    name: inner.name,
    decide: (state: DemoState, context: Parameters<typeof inner.decide>[1]) =>
      inner.decide(clone(state.board), { ...context, seat: state.board.turn }),
  };
}

const stage = (state: DemoState): string =>
  state.engine.seats.length === 3 ? (state.engine.duel ? '둘째 판 (1:1) · ' : '첫째 판 (3인) · ') : '';

export const view = {
  colors: boardView.colors,
  label: boardView.label,
  path: (state: DemoState, turn: Turn): string[] => boardView.path(state.board, turn),
  draw: (state: DemoState, viewer: number, picking: { chosen: readonly string[]; next: readonly string[] }): string =>
    boardView.draw(state.board, viewer, picking, seatOf(state)),
  caption(state: DemoState, viewer: number): string {
    const result = state.engine.result;
    if (!result) return stage(state) + boardView.caption(state.board, viewer, seatOf(state));
    const order = result.ranking.map((id, rank) => `${String(rank + 1)}위 자리 ${String(roomSeat(id) + 1)}`).join(' · ');
    const mine = viewer < 0 ? '' : result.winners.includes(`p${String(viewer)}`) ? ' — 이겼습니다' : ' — 졌습니다';
    return `끝. ${order}${mine}`;
  },
};

