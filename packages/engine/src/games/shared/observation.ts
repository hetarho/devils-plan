// The observation quiz room shared by Cube Count and Flags Around the World, ported from the quiz flow of
// server.mjs (startRound, submitQuiz, grade, advanceTimed, roomState) for an open lobby (ARCH-7, ARCH-13).
// The state is plain data: the room's random source, the puzzles with their solutions, the planned computer
// answers and every seat's progress. The caller's clock reaches the engine only through create/act/advance/leave.

import { botLevel, planBotAnswers, type BotAnswer, type BotLevel } from '../../bots.ts';
import { createRng, int, type RngState } from '../../rng.ts';
import {
  judgeChallenge,
  memoryDuration,
  validAnswer,
  type Answer,
  type Challenge,
} from '../../toolkit.ts';
import type { GameEngine, Millis, SeatInfo, Step, Viewer } from '../../types.ts';
import { cloneState, nextAfter, UNAVAILABLE } from './match.ts';

/** The cube countdown and retry lock of the open lobby (PLAY-6), in milliseconds. */
export const CUBE_COUNTDOWN_MS = 3000;
export const CUBE_LOCK_MS = 20000;
/** The draws server.mjs made from its random source before a game began: room code, then 33 bytes per seat. */
const ROOM_DRAWS = 1;
const SEAT_DRAWS = 9 + 24;
const MATCH_ID_DRAWS = 9;

export type ObservationStage = 'question' | 'countdown' | 'reveal' | 'finished';

export interface ObservationPuzzle extends Challenge<{
  board?: number[][];
  answerWindow?: number;
}> {
  /** Flags: how many of the shown flags the board asks for; the points of a pick are hits over this. */
  picks?: number;
}

export interface Feedback {
  points: number;
  message: string;
  hits?: number;
}

export interface ObservationSeat {
  id: string;
  name: string;
  slot: number;
  bot: boolean;
  /** Only a seat's own computer level; a seat on the room's level has none. */
  botDifficulty?: BotLevel;
  left?: boolean;
  score: number;
  answer: Answer | null;
  feedback: Feedback | null;
  flagDraft: string[] | null;
  cubeLockUntil?: number;
  flagHits: number;
  flagTieHits?: number;
}

/** The legacy room result of a finished game: one entry per seat. */
export interface SeatResult {
  score: number;
  piecesEarned: number;
  message: string | null;
}

export interface ObservationState {
  gameId: string;
  /** The room's random source; every draw the legacy server made from it comes from here. */
  rng: RngState;
  difficulty: string;
  botDifficulty: BotLevel;
  /** The latest time the engine was given; views read it for the observation window and the retry lock. */
  now: Millis;
  stage: ObservationStage;
  round: number;
  roundLimit: number;
  startedAt: Millis;
  nextAt?: Millis;
  answerAt?: Millis;
  answerUntil?: Millis;
  quiz: ObservationPuzzle[];
  /** The generator's memory of recent puzzles, kept so a later round or tiebreak does not repeat them. */
  history: unknown[];
  seats: ObservationSeat[];
  botAnswers: BotAnswer<string>[];
  /** Cube Count: the seat ids in the order they solved the board. */
  cubeOrder?: string[];
  cubeSeats: number;
  /** Flags: the seat ids still playing the tiebreak round, and the round it is played in. */
  flagTie?: string[];
  flagTieRound?: number;
  result: SeatResult[] | null;
}

export interface ObservationOptions {
  rounds?: number;
  difficulty?: string;
  botDifficulty?: BotLevel;
}

/** What a game supplies: its puzzles for the given rounds, drawing on the history it is handed. */
export interface QuizMaker {
  id: string;
  version: number;
  quiz(seed: number, rounds: number, level: string, history: unknown[]): ObservationPuzzle[];
}

/** A refused move; `act` turns it into the legacy reason. */
class Refusal extends Error {}

function need(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Refusal(reason);
}

const drawSeed = (rng: RngState): number => int(rng, 0, 2 ** 32 - 1);

const present = (state: ObservationState): ObservationSeat[] =>
  state.seats.filter((seat) => !seat.left);

/** The seats playing this round: the flag tiebreak is played by the lowest tied seats only. */
function participants(state: ObservationState): ObservationSeat[] {
  const seated = present(state);
  return state.flagTie && state.round === state.flagTieRound
    ? seated.filter((seat) => state.flagTie?.includes(seat.id))
    : seated;
}

const isCube = (state: ObservationState): boolean => state.cubeOrder !== undefined;

const gradeValue = (state: ObservationState, seat: ObservationSeat): number =>
  Math.min(100, Math.round((seat.score * 100) / (state.flagTieRound ?? state.roundLimit)));

function startRound(state: ObservationState, now: Millis): void {
  state.stage = 'question';
  state.startedAt = now;
  delete state.nextAt;
  if (state.gameId === 'cube-count') state.cubeOrder = [];
  else delete state.cubeOrder;
  state.cubeSeats = present(state).length;
  const puzzle = state.quiz[state.round];
  const view = puzzle?.view;
  if (puzzle && view && state.seats.some((seat) => seat.bot && !seat.left)) {
    state.botAnswers = planBotAnswers(
      participants(state),
      puzzle,
      state.botDifficulty,
      drawSeed(state.rng),
      now + memoryDuration(view),
      CUBE_LOCK_MS,
    );
  } else state.botAnswers = [];
  if (view?.memory.length) {
    state.answerAt = now + memoryDuration(view);
    if (view.answerWindow) state.answerUntil = state.answerAt + view.answerWindow;
    else delete state.answerUntil;
  } else {
    delete state.answerAt;
    delete state.answerUntil;
  }
  for (const seat of state.seats) {
    seat.answer = null;
    seat.feedback = null;
    seat.flagDraft = null;
    delete seat.cubeLockUntil;
  }
}

function judgeFlags(puzzle: ObservationPuzzle, value: Answer): Feedback {
  const picks = puzzle.picks ?? 1;
  const solution = puzzle.sample as string[];
  const hits = (value as string[]).filter((code) => solution.includes(code)).length;
  return {
    points: hits / picks,
    hits,
    message: `${String(picks)}개 중 ${String(hits)}개를 맞혔어요.`,
  };
}

function grade(state: ObservationState, make: QuizMaker): void {
  const puzzle = state.quiz[state.round];
  if (!puzzle) return;
  const playing = participants(state);
  for (const seat of present(state)) {
    const isPlaying = playing.includes(seat);
    seat.feedback = !isPlaying
      ? { points: 0, message: '최하위 동점자끼리 진행한 결정전이에요.' }
      : seat.answer === null
        ? { points: 0, hits: 0, message: '고른 국기가 없어요.' }
        : puzzle.picks === undefined
          ? { ...judgeChallenge(puzzle, seat.answer) }
          : judgeFlags(puzzle, seat.answer);
    if (state.round === state.flagTieRound) {
      if (isPlaying) seat.flagTieHits = seat.feedback.hits ?? 0;
    } else {
      seat.score += seat.feedback.points;
      seat.flagHits += seat.feedback.hits ?? 0;
    }
  }
  const seated = present(state);
  if (
    state.gameId === 'flag-memory' &&
    state.flagTieRound === undefined &&
    state.round + 1 === state.roundLimit &&
    seated.length > 1
  ) {
    const lowest = Math.min(...seated.map((seat) => seat.flagHits));
    const tied = seated.filter((seat) => seat.flagHits === lowest);
    if (tied.length > 1) {
      state.flagTie = tied.map((seat) => seat.id);
      state.flagTieRound = state.roundLimit;
      const extra = make.quiz(drawSeed(state.rng), 1, state.difficulty, state.history)[0];
      if (extra) state.quiz.push(extra);
      state.roundLimit += 1;
    }
  }
  state.stage = 'reveal';
}

/** The cube closes once everyone but one seat has solved it; the last unsolved seat ranks last. */
function countdownIfSolved(state: ObservationState, now: Millis): void {
  const seated = present(state);
  const solved = seated.filter((seat) => seat.answer !== null).length;
  if (solved < Math.max(1, seated.length - 1)) return;
  state.stage = 'countdown';
  state.nextAt = now + CUBE_COUNTDOWN_MS;
}

function submitCube(
  state: ObservationState,
  self: ObservationSeat,
  value: Answer,
  now: Millis,
): void {
  if (self.answer === value) return;
  need(self.answer === null, '이미 이 문제를 맞혔어요.');
  need(!((self.cubeLockUntil ?? 0) > now), '오답 후 20초 동안은 답할 수 없어요.');
  if (value !== state.quiz[state.round]?.sample) {
    self.cubeLockUntil = now + CUBE_LOCK_MS;
    self.feedback = { points: 0, message: '틀렸어요. 20초 뒤에 다시 답할 수 있어요.' };
    return;
  }
  self.answer = value;
  const order = state.cubeOrder ?? [];
  order.push(self.id);
  state.cubeOrder = order;
  const points = 1 - (order.length - 1) / state.cubeSeats;
  self.feedback = { points, message: `${String(order.length)}번째로 맞혔어요.` };
  self.score += points;
  countdownIfSolved(state, now);
}

function submitQuiz(
  state: ObservationState,
  make: QuizMaker,
  self: ObservationSeat,
  value: Answer,
  now: Millis,
): void {
  if (isCube(state)) submitCube(state, self, value, now);
  else {
    self.answer = value;
    if (participants(state).every((seat) => seat.answer !== null)) grade(state, make);
  }
}

/** Everything the clock does on its own up to `now`: computer answers, the answer window, the countdown. */
function advanceTimed(state: ObservationState, make: QuizMaker, now: Millis): void {
  const queue = state.botAnswers;
  while (state.stage === 'question' && (queue[0]?.at ?? Infinity) <= now) {
    const planned = queue.shift();
    const bot = state.seats.find((seat) => seat.id === planned?.id);
    if (planned && bot && !bot.left && bot.answer === null) {
      try {
        submitQuiz(state, make, bot, planned.value, planned.at);
      } catch (error) {
        // A planned answer that arrives inside the retry lock is simply not made.
        if (!(error instanceof Refusal)) throw error;
      }
    }
  }
  if (state.stage === 'question' && state.answerUntil !== undefined && now >= state.answerUntil) {
    for (const seat of participants(state)) {
      seat.answer ??= seat.flagDraft?.length ? seat.flagDraft : null;
    }
    grade(state, make);
  }
  if (state.stage !== 'countdown' || state.nextAt === undefined || now < state.nextAt) return;
  const nextAt = state.nextAt;
  if (state.round + 1 < state.roundLimit) {
    state.round += 1;
    startRound(state, nextAt);
  } else {
    delete state.nextAt;
    state.stage = 'finished';
  }
}

/** Records the result once the game is finished and stamps the engine's clock. */
function settle(state: ObservationState, now: Millis): Step<ObservationState> {
  state.now = now;
  if (state.stage === 'finished' && !state.result) {
    state.result = present(state).map((seat) => ({
      score: seat.score,
      piecesEarned: 0,
      message: seat.feedback?.message ?? null,
    }));
  }
  const question = state.stage === 'question';
  const deadline = nextAfter(now, [
    question ? state.answerAt : undefined,
    question ? state.answerUntil : undefined,
    question ? state.botAnswers[0]?.at : undefined,
    ...(question ? present(state).map((seat) => seat.cubeLockUntil) : []),
    state.stage === 'countdown' ? state.nextAt : undefined,
  ]);
  return { state, deadline };
}

function create(
  make: QuizMaker,
  options: ObservationOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): Step<ObservationState> {
  const level = options.difficulty ?? 'normal';
  const rounds = options.rounds ?? 1;
  const botDifficulty = options.botDifficulty ?? (level as BotLevel);
  const rng = createRng(seed);
  // The legacy room drew a code and the seats' ids and tokens, then the match id, before it drew the game's seed.
  for (let index = 0; index < ROOM_DRAWS + SEAT_DRAWS * seats.length + MATCH_ID_DRAWS; index += 1) {
    int(rng, 0, 2 ** 32 - 1);
  }
  const gameSeed = drawSeed(rng);
  let bots = 0;
  const history: unknown[] = [];
  const state: ObservationState = {
    gameId: make.id,
    rng,
    difficulty: level,
    botDifficulty: botLevel(undefined, botDifficulty),
    now,
    stage: 'question',
    round: 0,
    roundLimit: rounds,
    startedAt: now,
    quiz: make.quiz(gameSeed, rounds, level, history),
    history,
    seats: seats.map((info, index) => {
      bots += Number(info.bot);
      return {
        id: `p${String(index)}`,
        name: info.bot ? `컴퓨터 ${String(bots)}` : info.name,
        slot: index + 1,
        bot: info.bot,
        ...(info.bot &&
          info.botDifficulty !== undefined &&
          info.botDifficulty !== botDifficulty && { botDifficulty: info.botDifficulty }),
        score: 0,
        answer: null,
        feedback: null,
        flagDraft: null,
        flagHits: 0,
      };
    }),
    botAnswers: [],
    cubeSeats: 0,
    result: null,
  };
  startRound(state, now);
  return settle(state, now);
}

/** The round's answers of every seat, after the quiz moved on. */
const sameRound = (state: ObservationState, round: unknown): boolean =>
  round === undefined || round === state.round;

const STALE_ROUND = '이미 끝난 라운드예요.';
const NOT_HOST = '방장만 진행할 수 있습니다.';

function request(
  state: ObservationState,
  make: QuizMaker,
  self: ObservationSeat,
  action: unknown,
  now: Millis,
): void {
  const body = (typeof action === 'object' && action !== null ? action : {}) as Record<
    string,
    unknown
  >;
  const puzzle = state.quiz[state.round];
  const host = present(state).find((seat) => !seat.bot);
  switch (body.request) {
    case 'answer': {
      need(puzzle && state.stage === 'question' && sameRound(state, body.round), STALE_ROUND);
      need(participants(state).includes(self), '동점 결정전에는 최하위 동점자만 참가해요.');
      const { view } = puzzle;
      need(
        now - state.startedAt >= memoryDuration(view),
        '관찰 시간이 끝난 뒤 제출할 수 있습니다.',
      );
      need(
        validAnswer(view.input, body.value),
        view.board
          ? '큐브 개수는 허용 범위 안의 정수로 입력해 주세요.'
          : '제시된 국기 중에서 요구된 수만큼 골라 주세요.',
      );
      need(
        self.answer === null || JSON.stringify(self.answer) === JSON.stringify(body.value),
        '이미 답을 제출했습니다.',
      );
      submitQuiz(state, make, self, body.value, now);
      return;
    }
    case 'draft': {
      need(puzzle && state.stage === 'question' && sameRound(state, body.round), STALE_ROUND);
      need(
        state.answerUntil !== undefined &&
          state.answerAt !== undefined &&
          now >= state.answerAt &&
          self.answer === null &&
          participants(state).includes(self),
        '지금은 국기를 고를 수 없어요. 관찰과 선택 시간을 확인해 주세요.',
      );
      need(
        validAnswer({ ...puzzle.view.input, min: 0 }, body.value),
        '제시된 국기 중에서 선택해 주세요.',
      );
      self.flagDraft = body.value as string[];
      return;
    }
    case 'reveal': {
      need(host === self, NOT_HOST);
      need(
        puzzle &&
          !isCube(state) &&
          state.answerUntil === undefined &&
          state.stage === 'question' &&
          sameRound(state, body.round) &&
          self.answer !== null,
        '진행 중인 라운드에 답을 제출해 주세요.',
      );
      grade(state, make);
      return;
    }
    case 'next': {
      need(host === self, NOT_HOST);
      need(
        state.stage === 'reveal' && sameRound(state, body.round),
        '현재 라운드가 채점된 후 진행할 수 있습니다.',
      );
      if (state.round + 1 < state.roundLimit) {
        state.round += 1;
        startRound(state, now);
      } else state.stage = 'finished';
      return;
    }
    default:
      throw new Refusal(UNAVAILABLE);
  }
}

const NO_SEAT = '방에 다시 입장해 주세요.';

// ---- views -----------------------------------------------------------------------------------------------

type Json = Record<string, unknown>;

function puzzleView(
  state: ObservationState,
  self: ObservationSeat | null,
  reveal: boolean,
): Json | undefined {
  const puzzle = state.quiz[state.round];
  if (!puzzle) return undefined;
  const { memory, grids, input, ...view } = puzzle.view;
  if (!memory.length) {
    return {
      ...puzzle.view,
      ...(reveal && state.gameId === 'cube-count' && { answer: puzzle.sample }),
    };
  }
  const answerAt = state.answerAt ?? 0;
  if (!reveal && state.now < answerAt) {
    const observation = input.mode === 'pick' ? { ...input, options: [] } : input;
    return { ...view, phase: 'observe', memory: memory, grids: [], input: observation };
  }
  const answerWindow = (view as { answerWindow?: number }).answerWindow;
  if (reveal && answerWindow) {
    const selected = Array.isArray(self?.answer) ? self.answer : [];
    const solution = puzzle.sample as string[];
    const results = grids.map((board) => ({
      ...board,
      cells: board.cells.map((cell) => {
        const { action, ...rest } = cell;
        const correct = action !== undefined && solution.includes(action);
        const picked = action !== undefined && selected.includes(action);
        return {
          ...rest,
          ...(correct
            ? { result: picked ? 'matched' : 'missed' }
            : picked
              ? { result: 'wrong' }
              : {}),
        };
      }),
    }));
    return { ...view, phase: 'result', memory: [], grids: results, input };
  }
  return {
    ...view,
    phase: 'choose',
    memory: [],
    grids,
    input,
    ...(answerWindow && { draft: self?.flagDraft ?? [] }),
  };
}

function view(state: ObservationState, viewer: Viewer): Json {
  const self = viewer === 'spectator' ? null : (state.seats[viewer] ?? null);
  const reveal = ['countdown', 'reveal', 'finished'].includes(state.stage);
  const flags = state.gameId === 'flag-memory';
  const seated = present(state);
  return {
    stage: state.stage,
    round: state.round,
    roundLimit: state.roundLimit,
    nextAt: state.nextAt,
    answerUntil: state.answerUntil,
    gameId: state.gameId,
    gameDifficulty: state.difficulty,
    startedAt: state.startedAt,
    playing: true,
    lockedUntil:
      isCube(state) && self?.cubeLockUntil !== undefined && self.cubeLockUntil > state.now
        ? self.cubeLockUntil
        : undefined,
    submitted: self?.answer != null,
    choice: self?.answer ?? null,
    flagTiebreak:
      state.round === state.flagTieRound
        ? state.flagTie?.includes(self?.id ?? '')
          ? 'playing'
          : 'watching'
        : undefined,
    players: seated.map((seat) => {
      const gameScores = [gradeValue(state, seat)];
      return {
        id: seat.id,
        name: seat.name,
        slot: seat.slot,
        bot: seat.bot,
        score: seat.score,
        gameScores,
        playing: true,
        ...(seat.bot && { botDifficulty: seat.botDifficulty ?? null }),
        pieces: 0,
        pieceReserved: false,
        pieceBonus: 0,
        piecesEarned: 0,
        totalScore: gameScores.reduce((total, score) => total + score, 0),
        submitted: seat.answer !== null,
        ...(flags && {
          flagHits: seat.flagHits,
          flagRoundHits: reveal ? seat.feedback?.hits : undefined,
          flagTieHits: seat.flagTieHits,
        }),
        ...(isCube(state) && { solveRank: (state.cubeOrder?.indexOf(seat.id) ?? -1) + 1 || null }),
      };
    }),
    puzzle: puzzleView(state, self, reveal),
    feedback: reveal || isCube(state) ? (self?.feedback ?? null) : null,
  };
}

/** The settled result for the room: each seat's share of the points and its last message, by seat index. */
export function resultOf(
  state: ObservationState,
): { scores: number[]; messages: (string | null)[] } | null {
  if (!state.result) return null;
  const divisor = state.flagTieRound ?? state.roundLimit;
  return {
    scores: state.result.map((entry) => Math.min(1, entry.score / divisor)),
    messages: state.result.map((entry) => entry.message),
  };
}

export type ObservationEngine = GameEngine<ObservationState, unknown, Json, ObservationOptions> & {
  result(state: ObservationState): ReturnType<typeof resultOf>;
};

/** The engine of one observation game, over the shared quiz room. */
export function observationEngine(make: QuizMaker): ObservationEngine {
  const run = (
    state: ObservationState,
    now: Millis,
    change: (next: ObservationState) => void,
  ): Step<ObservationState> => {
    const next = cloneState(state);
    advanceTimed(next, make, now);
    change(next);
    return settle(next, now);
  };
  return {
    id: make.id,
    version: make.version,
    create: (options, seed, seats, now) => create(make, options, seed, seats, now),
    act(state, seat, action, now) {
      try {
        return run(state, now, (next) => {
          const self = next.seats[seat];
          need(self && !self.left, NO_SEAT);
          request(next, make, self, action, now);
        });
      } catch (error) {
        if (error instanceof Refusal) return { reason: error.message };
        throw error;
      }
    },
    advance: (state, now) => run(state, now, () => undefined),
    leave: (state, seat, now) =>
      run(state, now, (next) => {
        const self = next.seats[seat];
        if (!self || self.left) return;
        self.left = true;
        if (next.stage !== 'question') return;
        if (isCube(next)) countdownIfSolved(next, now);
        else if (participants(next).every((entry) => entry.answer !== null)) grade(next, make);
      }),
    view,
    result: resultOf,
  };
}
