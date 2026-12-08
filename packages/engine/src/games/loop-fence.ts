// Loop Fence (울타리 치기), ported from the `fenceMatch` of games/matches/workbench-fence.mjs (ARCH-7, ARCH-13).
// Every seat privately draws one closed loop on the same board of clue cells and presses the buzzer; a buzz on
// a wrong answer passes nobody. The race ends when a single seat is left working or at its step's limit (15, 15, 15, 30 or 60 minutes).

import { botLevel, levelTable } from '../bots.ts';
import { levelValues } from '../levels.ts';
import { createRng, int, shuffle, type RngState } from '../rng.ts';
import { range } from '../toolkit.ts';
import type { GameEngine, Millis, SeatInfo, Step, Viewer } from '../types.ts';
import { cloneState, resultBySeat, seatId, UNAVAILABLE } from './shared/match.ts';
import {
  closeRace,
  finishSeat,
  leaveRace,
  raceBoard,
  raceDeadline,
  seatOf,
  type RaceGame,
  type RaceOptions,
  type RaceSeat,
} from './shared/race.ts';

export const ENGINE_VERSION = 1;

// Bot step time per seat level, apart from the board size in the level table. GAMES-20: normal is an
// average-player estimate.
const fenceDelay = levelTable({
  beginner: 11150,
  easy: 8200,
  normal: 8150,
  hard: 4600,
  expert: 3200,
});

const HELP =
  '점을 이웃 점으로 끌거나 두 점 사이를 눌러 가로세로 선을 그어요. 선이 엇갈리거나 갈라지지 않는 고리 하나를 만들고, 숫자 칸은 그 숫자만큼의 선으로 둘러싸야 해요. 마지막까지 답을 못 맞힌 한 명이 떨어져요.';
const WRONG =
  '아직 정답이 아니에요. 숫자마다 둘러싼 선의 수가 맞는지, 끊기거나 갈라지지 않은 고리 하나인지 확인해요.';
const OFF_BOARD = '판 안에서 두 점을 골라 주세요.';
const NOT_NEIGHBORS = '가로나 세로로 바로 이웃한 두 점을 이어 주세요.';
const REFUSED = '울타리나 × 표시를 놓거나 정답을 확인해 주세요.';

/** A numbered cell: the four edge codes around it and how many of them the loop uses. */
export interface Clue {
  sides: string[];
  hint: number;
}

export interface FenceSeat extends RaceSeat {
  /** Edge codes (`a.b`, smaller point first) of the fence lines drawn. */
  edges: string[];
  /** Edge codes marked empty. */
  marks: string[];
  tool: 'fence' | 'cross';
  /** How many edges of the answer a computer seat has drawn. */
  botStep: number;
}

export interface FenceState extends RaceGame<FenceSeat> {
  width: number;
  height: number;
  /** The edge codes of the answer loop. */
  outer: string[];
  /** The clues by cell index (row * width + column). */
  hints: Record<number, Clue>;
}

export type FenceOptions = RaceOptions;
export type FenceView = Record<string, unknown>;

const edgeCode = (first: number, second: number): string =>
  first < second ? `${String(first)}.${String(second)}` : `${String(second)}.${String(first)}`;

function pointsFor(width: number, column: number, row: number): string[] {
  const topLeft = row * (width + 1) + column;
  const bottomLeft = topLeft + width + 1;
  return [
    edgeCode(topLeft, topLeft + 1),
    edgeCode(topLeft, bottomLeft),
    edgeCode(topLeft + 1, bottomLeft + 1),
    edgeCode(bottomLeft, bottomLeft + 1),
  ];
}

function seededFence(
  width: number,
  height: number,
  clueCount: number,
  rng: RngState,
): { outer: string[]; hints: Record<number, Clue> } {
  // Edges that bound an odd number of the rows' spans, in the order the legacy set held them.
  const outer = new Set<string>();
  const rowStart = int(rng, 0, 1);
  const rowEnd = int(rng, height - 2, height - 1);
  let low = int(rng, 0, width - 3);
  let high = int(rng, low + 2, width - 1);
  for (let y = rowStart; y <= rowEnd; y += 1) {
    const shared = int(rng, low, high);
    low = int(rng, Math.max(0, low - 1), shared);
    high = int(rng, shared, Math.min(width - 1, high + 1));
    for (let x = low; x <= high; x += 1) {
      for (const edge of pointsFor(width, x, y)) {
        if (outer.has(edge)) outer.delete(edge);
        else outer.add(edge);
      }
    }
  }
  const hints: Record<number, Clue> = {};
  for (const index of shuffle(rng, range(width * height)).slice(0, clueCount)) {
    const sides = pointsFor(width, index % width, Math.floor(index / width));
    const hint = sides.filter((edge) => outer.has(edge)).length;
    if (hint <= 3) hints[index] = { sides, hint };
  }
  return { outer: [...outer], hints };
}

/** One connected loop: every drawn point has exactly two lines, and the lines form a single cycle. */
function closedLoop(selected: readonly string[]): boolean {
  if (selected.length < 4) return false;
  const neighbors = new Map<string, string[]>();
  const link = (from: string, to: string): void => {
    const points = neighbors.get(from);
    if (points) points.push(to);
    else neighbors.set(from, [to]);
  };
  for (const code of selected) {
    const [first, second] = code.split('.') as [string, string];
    link(first, second);
    link(second, first);
  }
  if ([...neighbors.values()].some((points) => points.length !== 2)) return false;
  const seen = new Set<string>();
  const [start] = neighbors.keys();
  const open = start === undefined ? [] : [start];
  for (let point = open.pop(); point !== undefined; point = open.pop()) {
    if (seen.has(point)) continue;
    seen.add(point);
    open.push(...(neighbors.get(point) ?? []));
  }
  return seen.size === neighbors.size;
}

const sidesDrawn = (edges: readonly string[], sides: readonly string[]): number =>
  sides.filter((edge) => edges.includes(edge)).length;
const cluesOf = (game: FenceState): Clue[] => Object.values(game.hints);

const solved = (game: FenceState, player: FenceSeat): boolean =>
  closedLoop(player.edges) &&
  cluesOf(game).every(({ sides, hint }) => sidesDrawn(player.edges, sides) === hint);

// Used only to order unfinished seats if the site's safety clock runs out.
const progressOf =
  (game: FenceState) =>
  (player: FenceSeat): number =>
    cluesOf(game).filter(({ sides, hint }) => hint && sidesDrawn(player.edges, sides) === hint)
      .length;

function create(
  options: FenceOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): FenceState {
  const difficulty = options.difficulty ?? 'normal';
  const botDifficulty = options.botDifficulty ?? difficulty;
  const values = levelValues('loop-fence', difficulty);
  const [width, height, clues, limit] = [
    values.width,
    values.height,
    values.clues,
    values.limit,
  ] as [number, number, number, number];
  const rng = createRng(seed);
  const { outer, hints } = seededFence(width, height, clues, rng);
  return {
    width,
    height,
    outer,
    hints,
    rng,
    phase: 'work',
    round: 1,
    seats: seats.length,
    order: [],
    gone: [],
    dueAt: now + limit * 60_000,
    botDifficulty,
    players: seats.map(({ name, bot, botDifficulty: level }, index) => ({
      id: seatId(index),
      name,
      bot,
      botDifficulty: level,
      edges: [],
      marks: [],
      tool: 'fence',
      botStep: 0,
      next:
        now + fenceDelay[botLevel({ botDifficulty: level }, botDifficulty)] + 8500 + 600 * index,
    })),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Applies a move to the state in place: true, a refusal reason, or false for the legacy silent refusal. */
function play(game: FenceState, id: string, data: unknown): true | string | false {
  const player = seatOf(game, id);
  if (!player || !data || game.phase !== 'work' || game.order.includes(id)) return false;
  const move = isRecord(data) ? data : {};
  if (move.type === 'tool' && (move.tool === 'fence' || move.tool === 'cross')) {
    player.tool = move.tool;
  } else if (move.type === 'buzz') {
    if (solved(game, player)) finishSeat(game, player, progressOf(game));
    else player.message = WRONG;
  } else if (move.type === 'edge') {
    const { width, height } = game;
    const { from, to } = move;
    const limit = (width + 1) * (height + 1);
    if (
      typeof from !== 'number' ||
      typeof to !== 'number' ||
      ![from, to].every((point) => Number.isInteger(point) && point >= 0 && point < limit)
    ) {
      return OFF_BOARD;
    }
    const xGap = Math.abs((from % (width + 1)) - (to % (width + 1)));
    const yGap = Math.abs(Math.floor(from / (width + 1)) - Math.floor(to / (width + 1)));
    if (xGap + yGap !== 1) return NOT_NEIGHBORS;
    const cross = player.tool === 'cross';
    const include = cross ? player.marks : player.edges;
    const exclude = cross ? player.edges : player.marks;
    const code = edgeCode(from, to);
    const at = include.indexOf(code);
    if (at !== -1) include.splice(at, 1);
    else {
      include.push(code);
      const other = exclude.indexOf(code);
      if (other !== -1) exclude.splice(other, 1);
    }
    delete player.message;
  } else return REFUSED;
  return true;
}

function view(game: FenceState, viewer: Viewer): FenceView {
  const seat = seatOf(game, viewer === 'spectator' ? null : seatId(viewer));
  const edges = seat?.edges ?? [];
  const marks = seat?.marks ?? [];
  const active = game.phase === 'work' && Boolean(seat) && !game.order.includes(seat?.id ?? '');
  const columns = game.width * 2 + 1;
  const cells = range(columns * (game.height * 2 + 1)).map((index) => {
    const row = Math.floor(index / columns);
    const col = index % columns;
    const x = Math.floor(col / 2);
    const y = Math.floor(row / 2);
    const start = y * (game.width + 1) + x;
    if (row % 2 && col % 2) {
      const clue = game.hints[y * game.width + x];
      if (!clue) return { tone: 'fence-clue' };
      const used = sidesDrawn(edges, clue.sides);
      return {
        text: clue.hint,
        tone: used > clue.hint ? 'red' : used === clue.hint ? 'mint' : 'fence-clue',
      };
    }
    if (row % 2 === 0 && col % 2 === 0) {
      return {
        text: '·',
        tone: 'fence-dot',
        ...(active ? { drag: { type: 'edge', from: start }, drop: { to: start } } : {}),
      };
    }
    const horizontal = row % 2 === 0;
    const to = start + (horizontal ? 1 : game.width + 1);
    const code = edgeCode(start, to);
    const line = edges.includes(code);
    const mark = marks.includes(code);
    return {
      text: mark ? '×' : horizontal ? '─' : '│',
      tone:
        line || !mark ? `fence-${horizontal ? 'h' : 'v'}-${line ? 'on' : 'open'}` : 'fence-cross',
      ...(active ? { action: { type: 'edge', from: start, to } } : {}),
    };
  });
  return {
    phase: game.phase === 'work' ? 'draw' : game.phase,
    round: 1,
    title: '울타리 치기',
    ...(active ? { dueAt: game.dueAt } : {}),
    help: seat?.message ?? HELP,
    boards: [
      { label: seat ? '내 울타리 판' : '문제판', columns, style: 'fence', cells },
      raceBoard(game, '푸는 중'),
    ],
    groups: active
      ? [
          {
            label: '울타리 도구',
            controls: [
              {
                label: '선 긋기',
                tone: seat?.tool === 'fence' ? 'mint' : 'muted',
                action: { type: 'tool', tool: 'fence' },
              },
              {
                label: '빈 변 표시',
                tone: seat?.tool === 'cross' ? 'amber' : 'muted',
                action: { type: 'tool', tool: 'cross' },
              },
              { label: '답안 제출', action: { type: 'buzz' } },
            ],
          },
        ]
      : [],
  };
}

/** A computer seat draws the next edge of the answer, and presses the buzzer once the loop is done. */
function botMove(game: FenceState, player: FenceSeat): void {
  const edge = game.outer[player.botStep];
  player.botStep += 1;
  if (edge === undefined) play(game, player.id, { type: 'buzz' });
  else {
    const [from, to] = edge.split('.').map(Number);
    play(game, player.id, { type: 'edge', from, to });
  }
}

function advanceBots(game: FenceState, now: Millis): void {
  while (game.phase === 'work') {
    const player = game.players
      .filter((entry) => entry.bot && !entry.left && !game.order.includes(entry.id))
      .sort((a, b) => a.next - b.next)[0];
    if (!player || player.next > Math.min(now, game.dueAt)) break;
    botMove(game, player);
    player.next += fenceDelay[botLevel(player, game.botDifficulty)] + int(game.rng, 0, 950);
  }
  if (game.phase === 'work' && now >= game.dueAt) closeRace(game, progressOf(game), true);
}

const stepOf = (game: FenceState, now: Millis): Step<FenceState> => ({
  state: game,
  deadline: raceDeadline(game, now),
});

const engine: GameEngine<FenceState, unknown, FenceView, FenceOptions> & {
  result(state: FenceState): ReturnType<typeof resultBySeat>;
} = {
  id: 'loop-fence',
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
    advanceBots(game, now);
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
