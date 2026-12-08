// The God's Test (신의 시험), ported from the `magic` match of games/matches/workbench-pieces.mjs (ARCH-7, ARCH-13).
// One challenger fills a 3×3, 5×5 or 7×7 magic square, as the game step sets (GAMES-10), from the tiles 1 to size²
// within the step's limit; the 1 is fixed at the top centre. The moment every row, column and diagonal sum is equal
// the test is passed and a reward is chosen. Other seats only hear how it ended.

import { botLevel } from '../bots.ts';
import { levelValues } from '../levels.ts';
import { createRng, int, pick, shuffle, type RngState } from '../rng.ts';
import { range, sum } from '../toolkit.ts';
import type { GameEngine, Millis, SeatInfo, Step, Viewer } from '../types.ts';
import {
  cloneState,
  resultBySeat,
  seatId,
  UNAVAILABLE,
  type LegacyResult,
} from './shared/match.ts';
import { isMove } from './shared/fit.ts';
import { playerCourses, type RaceOptions, type RaceSeat } from './shared/race.ts';

export const ENGINE_VERSION = 2;

const REWARD = 10;
const REWARD_TIME = 30 * 1000;

// The one 3×3 magic square, with its 1 at the top centre, and its mirror image: the only two arrangements of 1 to 9
// that put the 1 there. A 3×3 has no wrapped-around (pandiagonal) square, so it is not drawn from `pattern`.
const LO_SHU: readonly (readonly number[])[] = [
  [8, 1, 6, 3, 5, 7, 4, 9, 2],
  [6, 1, 8, 7, 5, 3, 2, 9, 4],
];

/** The tile placed first: the 1 sits in the middle of the top row. */
const startOf = (size: number): number => (size - 1) / 2;

/** Every row, column and diagonal of a square of this side, as cell indexes. */
const linesOf = (size: number): number[][] => [
  ...range(size).map((y) => range(size).map((x) => y * size + x)),
  ...range(size).map((x) => range(size).map((y) => y * size + x)),
  range(size).map((index) => index * (size + 1)),
  range(size).map((index) => (index + 1) * (size - 1)),
];

// Slopes of the two families of parallel lines whose wrapped-around sums stay equal (a prime side only).
const slopesOf = (size: number): [number, number][] =>
  range(size - 1).flatMap((x) =>
    range(size - 1)
      .map((y): [number, number] => [x + 1, y + 1])
      .filter(([a, b]) => a !== b && (a + b) % size !== 0),
  );

const at = <T>(values: readonly T[], index: number): T => {
  const value = values[index];
  if (value === undefined) throw new RangeError(`no entry ${String(index)}`);
  return value;
};

// A 5×5 or 7×7 square stays magic when wrapped around, so the board is slid until 1 sits on its fixed square. The
// 3×3 is one of the two Lo Shu arrangements.
function pattern(rng: RngState, size: number): number[] {
  if (size === 3) return [...pick(rng, LO_SHU)];
  const cells = size ** 2;
  const slopes = slopesOf(size);
  const [a, b] = pick(rng, slopes);
  const [c, d] = pick(
    rng,
    slopes.filter(([x, y]) => (a * y - b * x) % size !== 0),
  );
  const major = shuffle(rng, range(size));
  const minor = shuffle(rng, range(size));
  const square = range(cells).map((cell) => {
    const x = cell % size;
    const y = Math.floor(cell / size);
    return size * at(major, (a * x + b * y) % size) + at(minor, (c * x + d * y) % size) + 1;
  });
  const first = square.indexOf(1);
  const slideX = (first % size) - startOf(size) + size;
  const slideY = Math.floor(first / size);
  return range(cells).map((cell) =>
    at(
      square,
      ((Math.floor(cell / size) + slideY) % size) * size + (((cell % size) + slideX) % size),
    ),
  );
}

/** Any arrangement of the tiles whose every line sums alike is magic, not only the dealt one. */
const solved = (cells: readonly (number | null)[], size: number): boolean => {
  if (!cells.every(Boolean)) return false;
  const lines = linesOf(size);
  const total = (line: readonly number[]): number => sum(line.map((index) => Number(cells[index])));
  return lines.every((line) => total(line) === total(at(lines, 0)));
};

export interface MagicSeat extends RaceSeat {
  /** The challenger's board; the other seats have none. */
  cells?: (number | null)[];
}

export interface MagicResult extends LegacyResult {
  reward?: string | undefined;
  pieces?: Record<string, number>;
}

export interface MagicState {
  phase: 'work' | 'reward' | 'finished';
  round: number;
  /** The side of the square, and the minutes the step gives (GAMES-10). */
  size: number;
  minutes: number;
  /** The square the challenger's clues come from; bots play it and no view carries it. */
  solution: number[];
  rng: RngState;
  botDifficulty?: string | undefined;
  startedAt: number;
  dueAt: number;
  players: MagicSeat[];
  passed?: boolean;
  result?: MagicResult;
}

export type MagicOptions = RaceOptions;
export type MagicView = Record<string, unknown>;

// One challenger, one attempt, the step's limit. Other seats, if any, only hear how it ended.
function create(
  options: MagicOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): MagicState {
  const rng = createRng(seed);
  const { size: side, given, limit } = levelValues('magic', options.difficulty ?? 'normal');
  const size = Number(side);
  const minutes = Number(limit);
  const start = startOf(size);
  const solution = pattern(rng, size);
  const clues = new Set(
    shuffle(
      rng,
      range(size ** 2).filter((cell) => cell !== start),
    ).slice(0, Number(given)),
  );
  const level = options.botDifficulty ?? options.difficulty;
  return {
    phase: 'work',
    round: 1,
    size,
    minutes,
    solution,
    rng,
    botDifficulty: level,
    startedAt: now,
    dueAt: now + minutes * 60_000,
    players: seats.map(({ name, bot, botDifficulty: own }, seat) => ({
      id: seatId(seat),
      name,
      bot,
      botDifficulty: own,
      next: now + playerCourses[botLevel({ botDifficulty: own }, level)],
      ...(seat
        ? {}
        : {
            cells: solution.map((value, cell) =>
              cell === start || clues.has(cell) ? value : null,
            ),
          }),
    })),
  };
}

function close(game: MagicState, passed: boolean, reward?: string): void {
  const [player, ...others] = game.players;
  if (!player) throw new Error('magic without a challenger');
  game.phase = 'finished';
  game.passed = passed;
  const note = !passed
    ? `${String(game.minutes)}분 안에 마방진을 완성하지 못했어요.`
    : reward === 'token'
      ? '신의 시험을 통과했어요. 상금의 징표 1개를 골랐어요.'
      : `신의 시험을 통과했어요. 피스 ${String(REWARD)}개를 받아요.`;
  game.result = {
    ranking: game.players.map(({ id }) => id),
    scores: Object.fromEntries(
      game.players.map(({ id }) => [id, Number(passed && id === player.id)]),
    ),
    messages: Object.fromEntries([
      [player.id, note],
      ...others.map(({ id }): [string, string] => [
        id,
        passed ? '도전자가 신의 시험을 통과했어요.' : '도전자가 신의 시험에 실패했어요.',
      ]),
    ]),
    ...(passed ? { reward, pieces: { [player.id]: reward === 'pieces' ? REWARD : 0 } } : {}),
  };
}

function view(game: MagicState, viewer: Viewer): MagicView {
  const id = viewer === 'spectator' ? null : seatId(viewer);
  const [player] = game.players;
  if (!player) throw new Error('magic without a challenger');
  const common = { title: '신의 시험', phase: game.phase, round: 1 };
  const state =
    game.phase === 'work'
      ? '시험 중'
      : game.phase === 'reward'
        ? '통과 · 보상 고르는 중'
        : game.passed
          ? '통과'
          : '실패';
  const status = {
    label: '도전 현황',
    columns: 1,
    style: 'score-board',
    cells: [
      {
        text: player.name,
        detail: state,
        tone: game.phase === 'work' ? 'muted' : game.passed === false ? 'red' : 'mint',
      },
    ],
  };
  if (player.id !== id || player.left || !player.cells) {
    return {
      ...common,
      help: '도전자는 혼자 시험을 치러요. 밖에서는 통과했는지만 알 수 있어요.',
      boards: [status],
      groups: [],
    };
  }
  const { size, minutes } = game;
  const cells = size ** 2;
  const start = startOf(size);
  const active = game.phase === 'work';
  const used = new Set(player.cells);
  const surface = player.cells.map((block, cell) => ({
    text: block,
    tone: cell === start ? 'amber' : block ? 'ivory' : 'mosaic-recess',
    ...(active && cell !== start ? { drop: { type: 'place', cell } } : {}),
    ...(active && block && cell !== start ? { drag: { block } } : {}),
  }));
  const help =
    game.phase === 'reward'
      ? '시험을 통과했어요. 피스 10개와 상금의 징표 1개 가운데 보상을 하나 골라요.'
      : game.result
        ? game.result.messages?.[player.id]
        : `숫자 타일 1~${String(cells)}를 한 번씩 놓아 모든 가로줄, 세로줄, 두 대각선의 합을 똑같이 맞춰요. 1은 맨 윗줄 가운데에 붙어 있고, ${String(minutes)}분 안에 완성하는 순간 통과해요.`;
  return {
    ...common,
    ...(game.result ? {} : { dueAt: game.dueAt }),
    help,
    boards: [
      {
        label: `${String(size)}×${String(size)} 시험판`,
        columns: size,
        style: 'mosaic',
        cells: surface,
      },
      status,
    ],
    groups: active
      ? [
          {
            label: '숫자 타일',
            controls: range(cells)
              .map((index) => index + 1)
              .filter((block) => !used.has(block))
              .map((block) => ({ label: String(block), tone: 'ivory', drag: { block } })),
          },
          {
            label: '시험판 조작',
            controls: [
              {
                label: '타일 보관함',
                detail: '판에 놓은 타일을 여기로 옮기면 회수해요',
                tone: 'muted',
                drop: { type: 'retrieve' },
              },
            ],
          },
        ]
      : game.phase === 'reward'
        ? [
            {
              label: '통과 보상',
              controls: [
                {
                  label: `피스 ${String(REWARD)}개`,
                  tone: 'amber',
                  action: { type: 'reward', choice: 'pieces' },
                },
                {
                  label: '상금의 징표 1개',
                  tone: 'purple',
                  action: { type: 'reward', choice: 'token' },
                },
              ],
            },
          ]
        : [],
  };
}

/** Applies a move in place: true, a refusal reason, or false for the legacy silent refusal. */
function play(game: MagicState, id: string, data: unknown, now: Millis): true | string | false {
  const [player] = game.players;
  if (!data || player?.id !== id || player.left || !player.cells) return false;
  const move = isMove(data) ? data : {};
  if (game.phase === 'reward') {
    if (move.type !== 'reward' || !['pieces', 'token'].includes(String(move.choice))) {
      return '피스 또는 상금의 징표를 골라 주세요.';
    }
    close(game, true, String(move.choice));
    return true;
  }
  if (game.phase !== 'work') return false;
  const { block, cell } = move;
  if (
    typeof block !== 'number' ||
    !Number.isInteger(block) ||
    block <= 1 ||
    block > game.size ** 2
  ) {
    return '1은 고정되어 있어요. 다른 숫자 블록을 골라 주세요.';
  }
  const previous = player.cells.indexOf(block);
  if (move.type === 'retrieve') {
    if (previous === -1) return '보드 위에 놓인 블록만 다시 가져올 수 있어요.';
    player.cells[previous] = null;
    return true;
  }
  if (
    move.type !== 'place' ||
    typeof cell !== 'number' ||
    !Number.isInteger(cell) ||
    cell < 0 ||
    cell >= game.size ** 2 ||
    cell === startOf(game.size)
  ) {
    return '1이 고정된 칸을 피해서 보드 위에 블록을 놓아 주세요.';
  }
  if (previous !== -1) player.cells[previous] = player.cells[cell] ?? null;
  player.cells[cell] = block;
  // The test is passed the moment the square is right. There is no separate check to ask for.
  if (solved(player.cells, game.size)) {
    game.phase = 'reward';
    game.passed = true;
    game.dueAt = (Number.isFinite(now) ? now : game.startedAt) + REWARD_TIME;
  }
  return true;
}

function advance(game: MagicState, now: Millis): void {
  const [player] = game.players;
  if (!player) return;
  while (!game.result && player.bot && player.cells && player.next <= Math.min(now, game.dueAt)) {
    const cell = player.cells.findIndex((value, index) => value !== game.solution[index]);
    play(
      game,
      player.id,
      game.phase === 'reward'
        ? { type: 'reward', choice: 'pieces' }
        : { type: 'place', cell, block: game.solution[cell] },
      player.next,
    );
    player.next += playerCourses[botLevel(player, game.botDifficulty)] + int(game.rng, 0, 5000);
  }
  if (game.result || now < game.dueAt) return;
  if (game.phase === 'reward') close(game, true, 'pieces');
  else close(game, false);
}

function leave(game: MagicState, id: string): void {
  const [player] = game.players;
  if (game.result || player?.id !== id) return;
  player.left = true;
  if (game.phase === 'reward') close(game, true, 'pieces');
  else close(game, false);
}

const stepOf = (game: MagicState): Step<MagicState> => ({
  state: game,
  deadline: game.result ? null : nextDeadline(game),
});

/** The hour or reward limit, or the computer challenger's next move when it comes first. */
function nextDeadline(game: MagicState): Millis {
  const [player] = game.players;
  return player?.bot && player.cells ? Math.min(game.dueAt, player.next) : game.dueAt;
}

const engine: GameEngine<MagicState, unknown, MagicView, MagicOptions> & {
  result(state: MagicState): ReturnType<typeof resultBySeat>;
} = {
  id: 'magic',
  version: ENGINE_VERSION,
  create(options, seed, seats, now) {
    return stepOf(create(options, seed, seats, now));
  },
  act(state, seat, action, now) {
    const game = cloneState(state);
    const outcome = play(game, seatId(seat), action, now);
    if (outcome !== true) return { reason: outcome || UNAVAILABLE };
    return stepOf(game);
  },
  advance(state, now) {
    const game = cloneState(state);
    advance(game, now);
    return stepOf(game);
  },
  leave(state, seat) {
    const game = cloneState(state);
    leave(game, seatId(seat));
    return stepOf(game);
  },
  view,
  /** The settled result by seat index for the room (the legacy `result` stays keyed by seat id). */
  result: (state) => resultBySeat(state.result, state.players.length),
};

export default engine;
