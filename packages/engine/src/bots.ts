// Computer levels and the shared bot helpers (GAMES-11), ported from games/bot-level.mjs and games/bots.mjs.

import { createRng, int, pick, shuffle, type RngState } from './rng.ts';
import type { Answer, Challenge, NumberInput } from './toolkit.ts';

/** The five computer levels in order, with their lobby labels. */
export const BOT_LEVELS = Object.freeze([
  Object.freeze({ id: 'beginner', label: '아주 쉬움' }),
  Object.freeze({ id: 'easy', label: '쉬움' }),
  Object.freeze({ id: 'normal', label: '보통' }),
  Object.freeze({ id: 'hard', label: '어려움' }),
  Object.freeze({ id: 'expert', label: '아주 어려움' }),
] as const);

export type BotLevel = (typeof BOT_LEVELS)[number]['id'];

export const BOT_LEVEL_IDS: readonly BotLevel[] = Object.freeze(
  BOT_LEVELS.map((level) => level.id),
);

export const isBotLevel = (value: unknown): value is BotLevel =>
  typeof value === 'string' && (BOT_LEVEL_IDS as readonly string[]).includes(value);

/** The seat's own level, else the fallback, else normal. */
export function botLevel(
  seat?: { botDifficulty?: unknown },
  fallback: unknown = 'normal',
): BotLevel {
  if (isBotLevel(seat?.botDifficulty)) return seat.botDifficulty;
  return isBotLevel(fallback) ? fallback : 'normal';
}

export const levelRank = (level: unknown): number =>
  BOT_LEVEL_IDS.indexOf(botLevel(undefined, level));

export const atLeast = (level: unknown, other: unknown): boolean =>
  levelRank(level) >= levelRank(other);

export const atMost = (level: unknown, other: unknown): boolean =>
  levelRank(level) <= levelRank(other);

export type LevelTable<T> = Readonly<Record<BotLevel, T>>;

/** A table of values per level. A missing level throws, so an unconverted table never falls back silently. */
export function levelTable<T>(values: Partial<Record<BotLevel, T>>): LevelTable<T> {
  if (!BOT_LEVEL_IDS.every((level) => Object.hasOwn(values, level))) {
    throw new Error('bot level table needs ' + BOT_LEVEL_IDS.join(', '));
  }
  return Object.freeze(
    Object.fromEntries(BOT_LEVEL_IDS.map((level) => [level, values[level]])) as Record<BotLevel, T>,
  );
}

export const byLevel = <T>(
  table: LevelTable<T>,
  seat?: { botDifficulty?: unknown },
  fallback?: unknown,
): T => table[botLevel(seat, fallback)];

// Extension rule for a module that adds the two extreme levels (kept from games/bot-level.mjs):
// - A bot delay: beginner = easy × 1.9/1.4 and expert = hard × .45/.65, rounded to 50 ms, unless the module has a floor.
// - A mistake or slip chance: beginner = easy + (easy − normal), clamped to the valid range.
//   expert = 0, or the lowest value that still lets the module's rules finish.
// - A search width or depth: expert = hard plus one step, at most about twice hard's compute.
// - Decision branches: `level === "easy"` becomes `atMost(level, "easy")` and `level === "hard"` becomes
//   `atLeast(level, "hard")`. Each extreme then gets its own step beyond its neighbour.
// - When hard already plays the module's best rule with no slip left, expert keeps that rule and differs by timing.
// - An extreme never gains strength from hidden state. It only makes better or worse use of what its seat may see.
export const BOT_PACE = levelTable({
  beginner: 1.9,
  easy: 1.4,
  normal: 1,
  hard: 0.65,
  expert: 0.45,
});

/** The part of a game state that times its computer seats. */
export interface BotClock {
  botStart?: number;
  botAt?: number;
  dueAt?: number;
  botDifficulty?: unknown;
}

export function scheduleBots(game: BotClock, now: number, delay: number): void {
  game.botStart = now;
  game.botAt = now + delay;
}

/** When this seat acts: the room's bot time, scaled by the seat's pace against the room level. */
export function botDueAt(
  game: BotClock,
  seat?: { botDifficulty?: unknown },
  fallback: unknown = game.botDifficulty,
): number | undefined {
  const preferred = botLevel(seat, fallback);
  const baseline = botLevel(undefined, fallback);
  const { botStart, botAt } = game;
  if (
    preferred === baseline ||
    botStart === undefined ||
    botAt === undefined ||
    !Number.isFinite(botStart) ||
    !Number.isFinite(botAt)
  ) {
    return botAt;
  }
  const delay = ((botAt - botStart) * BOT_PACE[preferred]) / BOT_PACE[baseline];
  return Math.min(game.dueAt ?? Infinity, botStart + Math.round(delay));
}

// Quiz answers for Cube Count and Flags Around the World.
// `cube` (ms) and `cubeAccuracy` (%) set Cube Count answers; `quiz` (ms) and `flagAccuracy` (%) set flag picks.
// Rooms with a retry lock use `roomCube` when set; preset rounds use `cube`.
// `normal` is calibrated against the reference players of games/calibration/reference-quiz.mjs (GAMES-20, T087); its
// flag accuracy was re-measured at step 3 by T223, and hard's rose with it to stay above normal.
interface QuizProfile {
  cube: [number, number];
  roomCube?: [number, number];
  quiz: [number, number];
  cubeAccuracy: number;
  flagAccuracy: number;
  error: number;
}

const quizProfiles = levelTable<QuizProfile>({
  beginner: {
    cube: [16000, 24500],
    roomCube: [18500, 28500],
    quiz: [3400, 7500],
    cubeAccuracy: 20,
    flagAccuracy: 20,
    error: 8,
  },
  easy: {
    cube: [12000, 18000],
    roomCube: [17500, 27500],
    quiz: [2500, 5500],
    cubeAccuracy: 43,
    flagAccuracy: 43,
    error: 6,
  },
  normal: {
    cube: [9000, 15000],
    roomCube: [17000, 27000],
    quiz: [1800, 4200],
    cubeAccuracy: 66,
    flagAccuracy: 88,
    error: 4,
  },
  hard: { cube: [6500, 11500], quiz: [1300, 3200], cubeAccuracy: 84, flagAccuracy: 92, error: 2 },
  expert: { cube: [4200, 7500], quiz: [850, 2100], cubeAccuracy: 95, flagAccuracy: 95, error: 1 },
});

/** The mean cube count of step 3, the size the cube times below were measured at (GAMES-20, GAMES-10). */
export const CUBE_PACE_BASE = 31;

/** How much longer a computer takes to count an assembly of this many cubes: 1 up to the step 3 mean. */
export const cubePaceScale = (answer: number): number => Math.max(1, answer / CUBE_PACE_BASE);

function wrongNumber(input: NumberInput, sample: number, rng: RngState, error: number): number {
  const difference = int(rng, 1, error);
  const offset = pick(rng, [-difference, difference]);
  const clamp = (value: number) => Math.max(input.min, Math.min(input.max, value));
  const guess = clamp(sample + offset);
  return guess === sample ? clamp(sample - offset) : guess;
}

function guess(puzzle: Challenge, rng: RngState, profile: QuizProfile): Answer {
  const { input } = puzzle.view;
  const { sample } = puzzle;
  if (input.mode === 'number') {
    return int(rng, 1, 100) <= profile.cubeAccuracy
      ? sample
      : wrongNumber(input, sample as number, rng, profile.error);
  }
  // Each pick is remembered or guessed on its own, so a computer scores partial hits like a person does.
  const solution = sample as string[];
  const known = shuffle(rng, solution);
  const unknown = shuffle(
    rng,
    input.options.map((choice) => choice.value).filter((value) => !solution.includes(value)),
  );
  return Array.from({ length: input.max }, () => {
    const remembered =
      known.length > 0 && (int(rng, 1, 100) <= profile.flagAccuracy || unknown.length === 0);
    // Both lists run dry only when the input asks for more picks than it offers.
    return (remembered ? known.pop() : unknown.pop()) ?? '';
  });
}

export interface BotAnswer<Id> {
  id: Id;
  at: number;
  value: Answer;
}

/** Every computer seat's timed answers to one quiz puzzle, in time order. */
export function planBotAnswers<Id>(
  players: readonly { id: Id; bot?: boolean; botDifficulty?: unknown }[],
  puzzle: Challenge<{ board?: unknown }>,
  difficulty: unknown,
  seed: number,
  readyAt: number,
  cubeLock = 0,
): BotAnswer<Id>[] {
  const rng = createRng(seed);
  const queue: BotAnswer<Id>[] = [];
  for (const player of players) {
    const { id, bot } = player;
    if (!bot) continue;
    const profile = quizProfiles[botLevel(player, difficulty)];
    const { input } = puzzle.view;
    if (puzzle.view.board && input.mode === 'number') {
      const [soonest, latest] = cubeLock ? (profile.roomCube ?? profile.cube) : profile.cube;
      const scale = cubePaceScale(puzzle.sample as number);
      const at = readyAt + int(rng, Math.round(soonest * scale), Math.round(latest * scale));
      // A computer that slips guesses wrong first. Without a lock the slip comes just ahead of its planned answer;
      // where a wrong guess locks the terminal, it answers again only after the lock has passed.
      const miss = int(rng, 1, 100) > profile.cubeAccuracy;
      const wait = cubeLock ? cubeLock + int(rng, 800, 4000) : 0;
      if (miss) {
        queue.push({
          id,
          at: cubeLock ? at : at - 1600,
          value: wrongNumber(input, puzzle.sample as number, rng, profile.error),
        });
      }
      queue.push({ id, at: miss ? at + wait : at, value: puzzle.sample });
    } else {
      const at = readyAt + int(rng, ...profile.quiz);
      queue.push({ id, at, value: guess(puzzle, rng, profile) });
    }
  }
  return queue.sort((first, second) => first.at - second.at);
}
