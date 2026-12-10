// Symmetry Puzzle (대칭 퍼즐), ported from games/matches/workbench-symmetry.mjs (ARCH-7, ARCH-13, GAMES-19).
// Every seat privately joins the pieces of each dealt colour into one mirror-symmetric shape on a free bench and
// presses the buzzer; a buzz on unfinished work passes nobody. The step sets the colours, the pieces per set and the
// green set (GAMES-10). The race ends when a single seat is left working or at the step's cap (15, 30 or 60 minutes). The judge reads the submitted placement only, never the dealt solution.

import { levelTable } from '../bots.ts';
import { levelValues } from '../levels.ts';
import { createRng, int, pick, shuffle, type RngState } from '../rng.ts';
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
import {
  BENCH,
  fitPose,
  joinedGroups,
  judge,
  normalAngle,
  placedOutline,
  type PlacedPiece,
  type Pose,
} from './symmetric/symmetry-rules.ts';
import {
  EASIER_GREEN_SETS,
  SYMMETRY_SETS,
  THREE_PIECE_SETS,
  type SymmetrySet,
} from './symmetric/symmetry-sets.ts';

export const ENGINE_VERSION = 2;

// Symmetry Puzzle, per piece posed (nine at step 3). GAMES-20 (T097, re-measured at step 3 by T223): normal measured
// against the independent solver in calibration/reference-pieces.ts; the other levels keep the shared values.
const symmetryCourses = levelTable({ ...playerCourses, normal: 8850 });

const COLORS = [
  { label: '파랑', tone: 'blue' },
  { label: '빨강', tone: 'red' },
  { label: '초록', tone: 'mint' },
] as const;
const COUNT_WORDS = ['', '한', '두', '세', '네'] as const;
const word = (count: number): string => COUNT_WORDS[count] ?? String(count);
const helpOf = (colours: number, pieces: number): string =>
  `같은 색 조각 ${word(pieces)} 개를 돌려 변끼리 붙이세요. 한 선을 따라 접으면 양쪽이 포개지는 모양을 ${
    colours === 1 ? '파랑으로' : colours === 2 ? '파랑과 빨강 두 색으로' : '세 색 모두'
  } 만들고 버저를 누르세요. 조각은 뒤집을 수 없어요.`;
const unfinishedOf = (colours: number): string =>
  `아직 통과가 아니에요. ${word(colours)} 가지 모양을 다시 살펴보세요.`;
const WRONG_COLOR = '화면에 표시된 색을 골라 주세요.';
const WRONG_POSE = '현재 색의 조각은 이동하거나 회전할 수 있어요.';

/** The set a step's colour draws from: the library of its piece count, and for green the step's own set (GAMES-19). */
function banks(colours: number, pieces: number, green: string): (readonly SymmetrySet[])[] {
  const library = pieces === 3 ? THREE_PIECE_SETS : SYMMETRY_SETS;
  const greens =
    green === '쉬운 4조각' ? EASIER_GREEN_SETS : pieces === 3 ? library.green : SYMMETRY_SETS.green;
  return [library.blue, library.red, greens].slice(0, colours);
}

export interface SymmetrySeat extends RaceSeat {
  /** The colour set on the bench. */
  panel: number;
  /** Each colour's piece poses. */
  work: Pose[][];
  botMoves: number;
}

export interface SymmetryState extends RaceGame<SymmetrySeat> {
  rng: RngState;
  sets: SymmetrySet[];
}

export type SymmetryOptions = RaceOptions;
export type SymmetryView = Record<string, unknown>;

function deal(rng: RngState, sets: readonly SymmetrySet[]): Pose[][] {
  return sets.map(({ pieces }) => {
    const slots = shuffle(rng, [0, 1, 2, 3]);
    return pieces.map(({ outline }, index) => {
      const slot = slots[index] ?? 0;
      const angle = int(rng, 0, 359);
      const points = placedOutline({ outline, x: 0, y: 0, angle });
      const xs = points.map((p) => p[0]);
      const ys = points.map((p) => p[1]);
      return {
        x: BENCH.width * (0.25 + (slot % 2) / 2) - (Math.min(...xs) + Math.max(...xs)) / 2,
        y:
          BENCH.height * (0.25 + Math.floor(slot / 2) / 2) -
          (Math.min(...ys) + Math.max(...ys)) / 2,
        angle,
      };
    });
  });
}

const setAt = (game: SymmetryState, set: number): SymmetrySet => {
  const found = game.sets[set];
  if (!found) throw new RangeError(`no set ${String(set)}`);
  return found;
};

/** One colour's pieces as the seat has placed them. */
const assembled = (game: SymmetryState, player: SymmetrySeat, set: number) =>
  setAt(game, set).pieces.map(({ outline }, piece) => ({
    piece,
    outline,
    ...(player.work[set]?.[piece] ?? { x: 0, y: 0, angle: 0 }),
  }));

const helpFor = (game: SymmetryState): string =>
  helpOf(game.sets.length, game.sets[0]?.pieces.length ?? 0);

const progressOf =
  (game: SymmetryState) =>
  (player: SymmetrySeat): number =>
    game.sets.reduce((score, _, set) => {
      const pieces: PlacedPiece[] = assembled(game, player, set);
      return (
        score +
        (judge(pieces).ok ? 100 : 0) +
        Math.max(...joinedGroups(pieces).map((group) => group.length)) -
        1
      );
    }, 0);

function buzz(game: SymmetryState, player: SymmetrySeat): void {
  if (game.sets.every((_, set) => judge(assembled(game, player, set)).ok)) {
    finishSeat(game, player, progressOf(game));
  } else player.message = unfinishedOf(game.sets.length);
}

function create(
  options: SymmetryOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): SymmetryState {
  const rng = createRng(seed);
  const { colours, pieces, green, limit } = levelValues(
    'symmetric',
    options.difficulty ?? 'normal',
  ) as { colours: number; pieces: number; green: string; limit: number };
  const sets = banks(colours, pieces, green).map((bank) => pick(rng, bank));
  const poses = deal(rng, sets);
  const race = createRace(
    { ...options, limitMs: limit * 60_000 },
    seed,
    seats,
    now,
    () => ({ panel: 0, work: poses.map((set) => set.map((pose) => ({ ...pose }))), botMoves: 0 }),
    symmetryCourses,
  );
  return { ...race, sets };
}

function view(game: SymmetryState, viewer: Viewer): SymmetryView {
  const player = seatOf(game, viewer === 'spectator' ? null : seatId(viewer));
  const common = {
    title: '대칭 퍼즐',
    phase: game.phase,
    round: 1,
    rules: helpFor(game),
    help: player?.message ?? helpFor(game),
    boards: [raceBoard(game, '조립 중')],
    groups: [],
  };
  if (!player) return common;
  const locked = game.phase !== 'work' || game.order.includes(player.id);
  return {
    ...common,
    ...(locked ? {} : { dueAt: game.dueAt }),
    bench: {
      ...BENCH,
      sets: COLORS.slice(0, game.sets.length),
      set: player.panel,
      pieces: assembled(game, player, player.panel),
      locked,
    },
  };
}

/** Applies a move to the state in place: true, a refusal reason, or false for the legacy silent refusal. */
function play(game: SymmetryState, id: string, data: unknown): true | string | false {
  const player = seatOf(game, id);
  if (!player || !data || game.phase !== 'work' || game.order.includes(id)) return false;
  const move = (typeof data === 'object' ? data : {}) as Record<string, unknown>;
  if (move.type === 'buzz') {
    buzz(game, player);
    return true;
  }
  const { set, piece, x, y, angle } = move;
  if (typeof set !== 'number' || !Number.isInteger(set) || !game.sets[set]) return WRONG_COLOR;
  if (move.type === 'panel') {
    player.panel = set;
    return true;
  }
  const outline = game.sets[set].pieces[piece as number]?.outline;
  if (
    move.type !== 'pose' ||
    set !== player.panel ||
    typeof piece !== 'number' ||
    !Number.isInteger(piece) ||
    !outline ||
    'flip' in move ||
    ![x, y, angle].every(Number.isFinite)
  ) {
    return WRONG_POSE;
  }
  const poses = player.work[set];
  if (!poses) return WRONG_POSE;
  poses[piece] = fitPose({
    outline,
    x: x as number,
    y: y as number,
    angle: normalAngle(angle as number),
  });
  delete player.message;
  return true;
}

function botMove(game: RaceGame<SymmetrySeat>, player: SymmetrySeat): void {
  const state = game as SymmetryState;
  // Each set holds its own number of pieces: walk the sets until the move falls inside one.
  let left = player.botMoves;
  let set = 0;
  while (left >= setAt(state, set).pieces.length && set < state.sets.length - 1) {
    left -= setAt(state, set).pieces.length;
    set += 1;
  }
  const target = setAt(state, set).pieces[left];
  const poses = player.work[set];
  if (!target || !poses) return;
  const { x, y, angle } = target.home;
  poses[left] = { x: BENCH.width / 2 + x, y: BENCH.height / 2 + y, angle };
  player.botMoves += 1;
  if (player.botMoves === state.sets.reduce((sum, { pieces }) => sum + pieces.length, 0)) {
    buzz(state, player);
  }
}

const stepOf = (game: SymmetryState, now: Millis): Step<SymmetryState> => ({
  state: game,
  deadline: raceDeadline(game, now),
});

const engine: GameEngine<SymmetryState, unknown, SymmetryView, SymmetryOptions> & {
  result(state: SymmetryState): ReturnType<typeof resultBySeat>;
} = {
  id: 'symmetric',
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
    raceAdvance(game, now, botMove, progressOf(game), symmetryCourses);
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
