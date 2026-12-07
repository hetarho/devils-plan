// Piece Puzzle (피스 퍼즐), ported from the `mosaicMatch` of games/matches/workbench-pieces.mjs (ARCH-7, ARCH-13).
// Every seat privately fits eight original pieces into the one target silhouette and presses the buzzer; a buzz on
// unfinished work passes nobody. The race ends when a single seat is left working or after fifteen minutes.

import { levelTable } from '../bots.ts';
import { createRng, int, pick, shuffle, type RngState } from '../rng.ts';
import { range, sum } from '../toolkit.ts';
import type { GameEngine, Millis, SeatInfo, Step, Viewer } from '../types.ts';
import { cloneState, resultBySeat, seatId, UNAVAILABLE } from './shared/match.ts';
import {
  createRace,
  finishSeat,
  leaveRace,
  playerCourses,
  raceAdvance,
  raceBoard,
  raceDeadline,
  seatOf,
  type RaceGame,
  type RaceOptions,
  type RaceSeat,
} from './shared/race.ts';

export const ENGINE_VERSION = 1;

type Cell = [number, number];
const TINTS = ['amber', 'blue', 'red', 'mint', 'purple', 'wood', 'stone', 'ivory'];
const ROTATION_STEPS = 4;

// Piece Puzzle, per piece placed. GAMES-20 (T097): normal measured against the independent solver in
// games/calibration/reference-pieces.mjs; the other levels keep the shared values.
const pieceCourses = levelTable({ ...playerCourses, normal: 9400 });

const PUZZLE = {
  title: '피스 퍼즐',
  label: '조립 틀',
  help: '조각 여덟 개를 돌리거나 뒤집어 조립 틀에 나온 모양과 똑같이 맞춘 뒤 버저를 눌러요. 마지막까지 통과하지 못한 한 명이 떨어져요.',
  wrong: '아직 완성이 아니에요. 조각 여덟 개를 모두 조립 틀 안에 놓은 뒤 버저를 눌러요.',
  refused: '조각이 윤곽 안에 들어가고 다른 조각과 겹치지 않는지 확인해 주세요.',
};

interface Pose {
  anchor: number;
  rotation: number;
  flip: boolean;
}

export interface FitPiece {
  piece: number;
  shape: Cell[];
  /** A one-sided piece can be turned over. */
  handed: boolean;
  tint: string;
  /** The placement that fills the silhouette; bots play it and no view carries it. */
  solution: Pose;
}

export interface FitPanel {
  width: number;
  height: number;
  pieces: FitPiece[];
  /** The cells of the target silhouette. */
  target: number[];
}

export interface FitWork {
  placed: (Pose | null)[];
  rotations: number[];
  flips: boolean[];
}

export interface FitSeat extends RaceSeat {
  work: FitWork[];
  panel: number;
}

export interface FitState extends RaceGame<FitSeat> {
  rng: RngState;
  panels: FitPanel[];
}

export type FitOptions = RaceOptions;
export type FitView = Record<string, unknown>;

function rotateShape(shape: readonly Cell[], count: number): Cell[] {
  let cells = shape.map(([x, y]): Cell => [x, y]);
  for (let index = 0; index < count; index += 1) {
    const bottom = Math.max(...cells.map(([, row]) => row));
    cells = cells.map(([x, y]): Cell => [bottom - y, x]);
  }
  return cells;
}

function mirrored(shape: readonly Cell[]): Cell[] {
  const right = Math.max(...shape.map(([x]) => x));
  return shape.map(([x, y]): Cell => [right - x, y]);
}

// Physical pieces can be turned over as well as turned round.
const orient = (shape: readonly Cell[], rotation: number, flip: boolean): Cell[] =>
  rotateShape(flip ? mirrored(shape) : shape, rotation);
const shapeKey = (shape: readonly Cell[]): string =>
  shape
    .map(([x, y]) => y * 16 + x)
    .sort((a, b) => a - b)
    .join(',');
const chiral = (shape: readonly Cell[]): boolean =>
  !range(ROTATION_STEPS).some(
    (turn) => shapeKey(rotateShape(shape, turn)) === shapeKey(mirrored(shape)),
  );

function winding(rows: readonly (readonly [number, number])[]): Cell[] {
  return rows.flatMap(([left, right], y) => {
    const line = range(right - left + 1).map((index): Cell => [left + index, y]);
    return y % 2 ? line.reverse() : line;
  });
}

function outlines(count: number, width: number, target: number): [number, number][][] {
  const found: [number, number][][] = [];
  function fill(rows: [number, number][], remaining: number): void {
    const next = rows.length;
    if (next === count) {
      if (!remaining) found.push(rows);
      return;
    }
    const spare = count - next - 1;
    const firstSpan = Math.max(2, remaining - spare * width);
    const lastSpan = Math.min(width, remaining - spare * 2);
    for (let span = firstSpan; span <= lastSpan; span += 1) {
      for (let left = 0; left + span <= width; left += 1) {
        const right = left + span - 1;
        const previous = rows.at(-1);
        // Consecutive passes of the winding path must meet at the same edge.
        if (previous && previous[next % 2] !== (next % 2 ? right : left)) continue;
        fill([...rows, [left, right]], remaining - span);
      }
    }
  }
  fill([], target);
  return found;
}

const piecePaths = outlines(5, 7, 27).map(winding);

function layout(
  path: readonly Cell[],
  sizes: readonly number[],
  width: number,
  height: number,
  rng: RngState,
): FitPanel {
  let start = 0;
  const pieces = sizes.map((size, piece): FitPiece => {
    const chunk = path.slice(start, start + size);
    start += size;
    const left = Math.min(...chunk.map(([x]) => x));
    const top = Math.min(...chunk.map(([, y]) => y));
    const spread = chunk.map(([x, y]): Cell => [x - left, y - top]);
    const offset = int(rng, 0, 3);
    const turned = rotateShape(spread, offset);
    const handed = chiral(spread);
    // A one-sided piece may be lying face down on the tray.
    const flip = handed && int(rng, 0, 1) === 1;
    return {
      piece,
      shape: flip ? mirrored(turned) : turned,
      handed,
      tint: TINTS[piece % TINTS.length] ?? 'ivory',
      solution: {
        anchor: top * width + left,
        rotation: (ROTATION_STEPS - offset) % ROTATION_STEPS,
        flip,
      },
    };
  });
  return { width, height, pieces, target: path.map(([x, y]) => y * width + x) };
}

function makeLayouts(rng: RngState): FitPanel[] {
  const path = pick(rng, piecePaths);
  // Eight pieces, as handed out on the broadcast.
  return [layout(path, shuffle(rng, [3, 4, 3, 4, 3, 4, 3, 3]), 7, 5, rng)];
}

const emptyWork = (panels: readonly FitPanel[]): FitWork[] =>
  panels.map(({ pieces }) => ({
    placed: pieces.map(() => null),
    rotations: pieces.map(() => 0),
    flips: pieces.map(() => false),
  }));

const pieceOf = (panel: FitPanel, index: number): FitPiece => {
  const piece = panel.pieces[index];
  if (!piece) throw new RangeError(`no piece ${String(index)}`);
  return piece;
};

function placementCells(
  panel: FitPanel,
  piece: number,
  { anchor, rotation, flip }: Pose,
): number[] {
  const column = anchor % panel.width;
  const row = Math.floor(anchor / panel.width);
  return orient(pieceOf(panel, piece).shape, rotation, flip).map(([x, y]) => {
    const nextX = column + x;
    const nextY = row + y;
    return nextX >= panel.width || nextY >= panel.height ? -1 : nextY * panel.width + nextX;
  });
}

function paint(panel: FitPanel, work: FitWork, moving = -1): (number | null)[] {
  const board = Array<number | null>(panel.width * panel.height).fill(null);
  work.placed.forEach((place, index) => {
    if (!place || index === moving) return;
    for (const cell of placementCells(panel, index, place)) board[cell] = index;
  });
  return board;
}

function tryPlace(panel: FitPanel, work: FitWork, piece: number, spot: Pose): boolean {
  const { anchor, rotation, flip } = spot;
  if (!Number.isInteger(anchor) || anchor < 0 || anchor >= panel.width * panel.height) return false;
  const board = paint(panel, work, piece);
  const next = placementCells(panel, piece, spot);
  if (next.some((cell) => cell < 0 || board[cell] !== null || !panel.target.includes(cell))) {
    return false;
  }
  work.placed[piece] = { anchor, rotation, flip };
  work.rotations[piece] = rotation;
  work.flips[piece] = flip;
  return true;
}

type Move = Record<string, unknown>;
const isMove = (value: unknown): value is Move => typeof value === 'object' && value !== null;
const integer = (value: unknown): value is number => Number.isInteger(value);

/** Changes the seat's work for a place, lift, rotate or flip move; false when the move is refused. */
function workAction(panels: readonly FitPanel[], works: FitWork[], data: Move): boolean {
  const { set, piece } = data;
  if (!integer(set) || !integer(piece)) return false;
  const panel = panels[set];
  const work = works[set];
  if (!panel?.pieces[piece] || !work) return false;
  const spot = work.placed[piece] ?? null;
  if (data.type === 'place') {
    const { anchor, grabX = 0, grabY = 0 } = data;
    if (!integer(anchor) || !integer(grabX) || !integer(grabY)) return false;
    if (
      anchor < 0 ||
      anchor >= panel.width * panel.height ||
      grabX < 0 ||
      grabY < 0 ||
      anchor % panel.width < grabX ||
      Math.floor(anchor / panel.width) < grabY
    ) {
      return false;
    }
    const location = anchor - grabY * panel.width - grabX;
    return tryPlace(panel, work, piece, {
      anchor: location,
      rotation: work.rotations[piece] ?? 0,
      flip: work.flips[piece] ?? false,
    });
  }
  if (data.type === 'lift') {
    if (!spot) return false;
    work.placed[piece] = null;
    return true;
  }
  if (data.type !== 'rotate' && (data.type !== 'flip' || !pieceOf(panel, piece).handed)) {
    return false;
  }
  const rotation =
    data.type === 'rotate'
      ? ((work.rotations[piece] ?? 0) + 1) % ROTATION_STEPS
      : (work.rotations[piece] ?? 0);
  const flip = data.type === 'flip' ? !work.flips[piece] : (work.flips[piece] ?? false);
  if (spot) return tryPlace(panel, work, piece, { anchor: spot.anchor, rotation, flip });
  work.rotations[piece] = rotation;
  work.flips[piece] = flip;
  return true;
}

function surfaceBoard(
  panel: FitPanel,
  work: FitWork,
  set: number,
  disabled: boolean,
): Record<string, unknown> {
  const board = paint(panel, work);
  const labels = new Map(
    work.placed.flatMap((placement, piece) =>
      placement ? [[piece, Math.min(...placementCells(panel, piece, placement))] as const] : [],
    ),
  );
  return {
    label: PUZZLE.label,
    columns: panel.width,
    style: 'mosaic',
    cells: board.map((piece, anchor) => {
      if (!panel.target.includes(anchor)) return { tone: 'mosaic-void' };
      if (piece === null) {
        return {
          tone: 'mosaic-recess',
          ...(disabled ? {} : { drop: { type: 'place', set, anchor } }),
        };
      }
      const placed = work.placed[piece];
      return {
        tone: pieceOf(panel, piece).tint,
        text: labels.get(piece) === anchor ? piece + 1 : '',
        ...(disabled || !placed
          ? {}
          : {
              drag: {
                set,
                piece,
                grabX: (anchor % panel.width) - (placed.anchor % panel.width),
                grabY: Math.floor(anchor / panel.width) - Math.floor(placed.anchor / panel.width),
              },
              drop: { type: 'place', set, anchor },
            }),
      };
    }),
  };
}

// The grab point is an occupied square, so a piece lands where it is dropped even if its corner is empty.
function trayPiece(shape: readonly Cell[], rotation: number, flip: boolean) {
  const turned = orient(shape, rotation, flip);
  const [grabX, grabY] = turned.reduce((first, candidate) =>
    candidate[1] < first[1] || (candidate[1] === first[1] && candidate[0] < first[0])
      ? candidate
      : first,
  );
  return { shape: turned, grabX, grabY };
}

const liftBin = {
  label: '조각 회수함',
  detail: '놓은 조각을 여기로 옮기면 판에서 빠져요',
  tone: 'muted',
  drop: { type: 'lift' },
};

function assemblySurface(panel: FitPanel, work: FitWork, set: number, disabled: boolean) {
  const boards = [surfaceBoard(panel, work, set, disabled)];
  const groups: Record<string, unknown>[] = disabled
    ? []
    : [
        {
          label: `${PUZZLE.label} 조각 받침`,
          controls: panel.pieces.map(({ piece, shape, tint }) => {
            const {
              shape: turned,
              grabX,
              grabY,
            } = trayPiece(shape, work.rotations[piece] ?? 0, work.flips[piece] ?? false);
            return {
              label: `조각 ${String(piece + 1)}`,
              detail: work.placed[piece] ? '판에 놓임' : undefined,
              tone: tint,
              shape: turned,
              drag: { piece, set, grabX, grabY },
            };
          }),
        },
        {
          label: panel.pieces.some(({ handed }) => handed)
            ? '조각 돌리기 · 뒤집기 · 회수'
            : '조각 돌리기 · 회수',
          controls: [
            ...panel.pieces.flatMap(({ piece, handed }) => [
              { label: `${String(piece + 1)}번 돌리기`, action: { type: 'rotate', set, piece } },
              ...(handed
                ? [{ label: `${String(piece + 1)}번 뒤집기`, action: { type: 'flip', set, piece } }]
                : []),
            ]),
            liftBin,
          ],
        },
      ];
  return { boards, groups };
}

const panelDone = (work: readonly FitWork[], set: number): boolean =>
  (work[set]?.placed ?? []).every(Boolean);

const progressOf =
  (game: FitState) =>
  (seat: FitSeat): number =>
    sum(
      game.panels.map(
        (_, set) =>
          100 * Number(panelDone(seat.work, set)) +
          (seat.work[set]?.placed ?? []).filter(Boolean).length,
      ),
    );

// As on the broadcast, a player presses the buzzer to have the work checked. Nothing confirms a shape before that.
function buzz(game: FitState, player: FitSeat): void {
  if (game.panels.every((_, set) => panelDone(player.work, set))) {
    finishSeat(game, player, progressOf(game));
  } else player.message = PUZZLE.wrong;
}

function create(
  options: FitOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): FitState {
  const panels = makeLayouts(createRng(seed));
  const race = createRace(
    options,
    seed,
    seats,
    now,
    () => ({ work: emptyWork(panels), panel: 0 }),
    pieceCourses,
  );
  return { ...race, panels };
}

function view(game: FitState, viewer: Viewer): FitView {
  const { title, help } = PUZZLE;
  const player = seatOf(game, viewer === 'spectator' ? null : seatId(viewer));
  const panel = game.panels[0];
  if (!panel) throw new Error('piece-fit without a panel');
  const common = { phase: game.phase, round: 1, title };
  if (!player) {
    return {
      ...common,
      help,
      boards: [
        surfaceBoard(
          panel,
          emptyWork([panel])[0] ?? { placed: [], rotations: [], flips: [] },
          0,
          true,
        ),
        raceBoard(game, '조립 중'),
      ],
      groups: [],
    };
  }
  const active = game.phase === 'work' && !game.order.includes(player.id);
  const set = player.panel;
  const shown = game.panels[set];
  const work = player.work[set];
  if (!shown || !work) throw new Error('piece-fit seat without a panel');
  const { boards, groups } = assemblySurface(shown, work, set, !active);
  if (active) {
    groups.push({
      label: '확인',
      controls: [{ label: '버저 누르기', tone: 'amber', action: { type: 'buzz' } }],
    });
  }
  return {
    ...common,
    help: player.message ?? help,
    ...(active ? { dueAt: game.dueAt } : {}),
    boards: [...boards, raceBoard(game, '조립 중')],
    groups,
  };
}

/** Applies a move to the state in place: true, a refusal reason, or false for the legacy silent refusal. */
function play(game: FitState, id: string, data: unknown): true | string | false {
  const player = seatOf(game, id);
  if (!player || !isMove(data) || game.phase !== 'work') return false;
  if (data.type === 'panel' && integer(data.set) && game.panels[data.set]) {
    player.panel = data.set;
    return true;
  }
  if (game.order.includes(id)) return false;
  if (data.type === 'buzz') buzz(game, player);
  else if (workAction(game.panels, player.work, data)) player.message = undefined;
  else return PUZZLE.refused;
  return true;
}

function botMove(game: RaceGame<FitSeat>, player: FitSeat): void {
  const state = game as FitState;
  for (const [set, panel] of state.panels.entries()) {
    const work = player.work[set];
    if (!work) continue;
    const piece = work.placed.indexOf(null);
    if (piece === -1) continue;
    tryPlace(panel, work, piece, pieceOf(panel, piece).solution);
    // A computer presses the buzzer as soon as its last piece is down.
    if (state.panels.every((_, index) => panelDone(player.work, index))) buzz(state, player);
    return;
  }
}

const stepOf = (game: FitState, now: Millis): Step<FitState> => ({
  state: game,
  deadline: raceDeadline(game, now),
});

const engine: GameEngine<FitState, unknown, FitView, FitOptions> & {
  result(state: FitState): ReturnType<typeof resultBySeat>;
} = {
  id: 'piece-fit',
  version: ENGINE_VERSION,
  create(options, seed, seats, now) {
    return stepOf(create(options, seed, seats, now), now);
  },
  act(state, seat, action, now) {
    const game = cloneState(state);
    const outcome = play(game, seatId(seat), action);
    if (outcome !== true) return { reason: outcome || UNAVAILABLE };
    return stepOf(game, now);
  },
  advance(state, now) {
    const game = cloneState(state);
    raceAdvance(game, now, botMove, progressOf(game), pieceCourses);
    return stepOf(game, now);
  },
  leave(state, seat, now) {
    const game = cloneState(state);
    leaveRace(game, seatId(seat), progressOf(game));
    return stepOf(game, now);
  },
  view,
  /** The settled result by seat index for the room (the legacy `result` stays keyed by seat id). */
  result: (state) => resultBySeat(state.result, state.seats),
};

export default engine;
