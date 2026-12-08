// Piece Puzzle (피스 퍼즐), ported from the `mosaicMatch` of games/matches/workbench-pieces.mjs (ARCH-7, ARCH-13).
// Every seat privately fits the step's four to eight original pieces into the one target silhouette and presses the
// buzzer; a buzz on unfinished work passes nobody. The race ends when a single seat is left working or at the step's
// limit (15, 15, 15, 30 or 60 minutes), both read from the level table (GAMES-10).

import { levelTable } from '../bots.ts';
import { levelValues } from '../levels.ts';
import { createRng, int, pick, shuffle, type RngState } from '../rng.ts';
import { range, sum } from '../toolkit.ts';
import type { GameEngine, Millis, SeatInfo, Step, Viewer } from '../types.ts';
import { cloneState, resultBySeat, seatId, UNAVAILABLE } from './shared/match.ts';
import {
  emptyWork,
  integer,
  isMove,
  liftBin,
  mirrored,
  pieceOf,
  rotateShape,
  chiral,
  ROTATION_STEPS,
  surfaceBoard,
  TINTS,
  trayPiece,
  tryPlace,
  workAction,
  type Cell,
  type FitPanel,
  type FitPiece,
  type FitWork,
} from './shared/fit.ts';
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

export const ENGINE_VERSION = 3;

// Piece Puzzle, per piece placed. GAMES-20 (T097, re-measured at step 3 by T223): normal measured against the
// independent solver in calibration/reference-pieces.ts; the other levels keep the shared values.
const pieceCourses = levelTable({ ...playerCourses, normal: 9000 });

const COUNT_WORDS = ['', '하나', '둘', '셋', '넷', '다섯', '여섯', '일곱', '여덟'] as const;
const countWord = (count: number): string => COUNT_WORDS[count] ?? String(count);

const PUZZLE = {
  title: '피스 퍼즐',
  label: '조립 틀',
  help: (count: number) =>
    `조각 ${countWord(count)} 개를 돌리거나 뒤집어 조립 틀에 나온 모양과 똑같이 맞춘 뒤 버저를 눌러요. 마지막까지 통과하지 못한 한 명이 떨어져요.`,
  wrong: (count: number) =>
    `아직 완성이 아니에요. 조각 ${countWord(count)} 개를 모두 조립 틀 안에 놓은 뒤 버저를 눌러요.`,
  refused: '조각이 윤곽 안에 들어가고 다른 조각과 겹치지 않는지 확인해 주세요.',
};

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

// One bank of winding silhouettes per piece count. Sizes sum to the target, and the layout's width and height are the
// `outlines` arguments (rows, width, target cells).
const SHAPES: Readonly<
  Record<number, { rows: number; width: number; target: number; sizes: readonly number[] }>
> = {
  4: { rows: 4, width: 5, target: 14, sizes: [3, 4, 3, 4] },
  5: { rows: 4, width: 6, target: 17, sizes: [3, 4, 3, 4, 3] },
  6: { rows: 5, width: 6, target: 20, sizes: [3, 4, 3, 4, 3, 3] },
  7: { rows: 5, width: 7, target: 24, sizes: [3, 4, 3, 4, 3, 4, 3] },
  8: { rows: 5, width: 7, target: 27, sizes: [3, 4, 3, 4, 3, 4, 3, 3] },
};

const pathBanks = new Map<number, Cell[][]>();
function pathsFor(count: number): Cell[][] {
  const cached = pathBanks.get(count);
  if (cached) return cached;
  const shape = SHAPES[count];
  if (!shape) throw new Error(`piece-fit has no silhouettes for ${String(count)} pieces`);
  const paths = outlines(shape.rows, shape.width, shape.target).map(winding);
  pathBanks.set(count, paths);
  return paths;
}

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

function makeLayouts(rng: RngState, count: number): FitPanel[] {
  const shape = SHAPES[count];
  if (!shape) throw new Error(`piece-fit has no silhouettes for ${String(count)} pieces`);
  const path = pick(rng, pathsFor(count));
  return [layout(path, shuffle(rng, [...shape.sizes]), shape.width, shape.rows, rng)];
}

function assemblySurface(panel: FitPanel, work: FitWork, set: number, disabled: boolean) {
  const boards = [surfaceBoard(panel, work, set, disabled, PUZZLE.label)];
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
  } else player.message = PUZZLE.wrong(game.panels[0]?.pieces.length ?? 0);
}

function create(
  options: FitOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): FitState {
  const { pieces, limit } = levelValues('piece-fit', options.difficulty ?? 'normal') as {
    pieces: number;
    limit: number;
  };
  const panels = makeLayouts(createRng(seed), pieces);
  const race = createRace(
    { ...options, limitMs: limit * 60_000 },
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
  const count = panel.pieces.length;
  const common = { phase: game.phase, round: 1, title };
  if (!player) {
    return {
      ...common,
      help: help(count),
      boards: [
        surfaceBoard(
          panel,
          emptyWork([panel])[0] ?? { placed: [], rotations: [], flips: [] },
          0,
          true,
          PUZZLE.label,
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
    help: player.message ?? help(count),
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
