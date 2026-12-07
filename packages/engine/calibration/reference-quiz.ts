// Cube Count and Flags Around the World reference players (GAMES-20): bounded solving models that stand in for an
// average player who has learned the rules. Each decides only from what its seat is shown: the cube board of the
// puzzle view (`board`, `input`) and the flag images of the observation slides and the answer grid (`memory`,
// `grids`). They never read the solution, and share no code with the bots.
// Ported from games/calibration/reference-quiz.mjs.
//
// Model constants, fixed before the first baseline run and not changed to reach a target:
//
// Cube, a bounded counting model. Processing unit = one occupied column of the height map.
// - Orient: 3000 ms, a quarter of the 12-second revolution, to place the assembly before counting.
// - Per column: 600 ms to find the column and keep track of it; per cube in it: 300 ms, the counting rate beyond the
//   subitizing range (about 250–350 ms per item, Trick & Pylyshyn 1994).
// - Every unit time is scaled by its own uniform factor between 0.75 and 1.25.
// - Entry: 1500 ms to type the number and submit.
// - Occlusion: a column lower than its neighbour in front of it in the starting view is misread by one cube (one too
//   few) with chance 10%. "In front" is the neighbour with the next higher first board index.
// - After a wrong answer it recounts at once with the same model and submits when both the recount and the 20-second
//   lock are over, plus the entry time. A recount that repeats a number already rejected is counted again.
//
// Flags, a bounded memory model. Processing unit = one flag exposure during observation.
// - Each exposure stores the flag with chance min(1, 4 / distinct flags), 4 being the working memory capacity of about
//   four items (Cowan 2001). A flag is remembered when at least one exposure stored it, so the chance rises with its
//   exposures and falls with the number of distinct flags: 1 − (1 − min(1, 4 / n))^exposures.
// - At the answer grid it picks the remembered flags it finds there first, then guesses the rest uniformly among the
//   remaining choices. A wrong pick costs nothing, so it fills every pick.
// - Timing: 1000 ms to take in the grid, then 2500 ms per pick. Picks made after the answer window closes are lost.

import type { Millis } from '../src/types.ts';
import type { Plan, Reference } from './harness.ts';
import { randomSource, type Random } from './random.ts';

export interface CubeModel {
  orientMs: number;
  columnMs: number;
  cubeMs: number;
  jitter: number;
  entryMs: number;
  occludedMiss: number;
  lockMs: number;
}
export const cubeModel: Readonly<CubeModel> = Object.freeze({
  orientMs: 3000,
  columnMs: 600,
  cubeMs: 300,
  jitter: 0.25,
  entryMs: 1500,
  occludedMiss: 0.1,
  lockMs: 20000,
});
export interface FlagModel {
  capacity: number;
  readMs: number;
  pickMs: number;
}
export const flagModel: Readonly<FlagModel> = Object.freeze({
  capacity: 4,
  readMs: 1000,
  pickMs: 2500,
});

const required = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new Error(`missing ${what}`);
  return value;
};
const chance = (random: Random, probability: number): boolean =>
  random.int(1, 10000) <= Math.round(probability * 10000);
const scaled = (random: Random, ms: number, jitter: number): number =>
  Math.round(ms * (1 - jitter + (random.int(0, 1000) / 1000) * 2 * jitter));

// One pass over the board: the count it reads and the time the pass takes.
export function countCubes(
  board: readonly (readonly number[])[],
  random: Random,
  model: CubeModel = cubeModel,
): { count: number; time: number } {
  let count = 0;
  let time = scaled(random, model.orientMs, model.jitter);
  board.forEach((row, x) => {
    row.forEach((height, z) => {
      if (!height) return;
      time += scaled(random, model.columnMs, model.jitter);
      for (let cube = 0; cube < height; cube += 1)
        time += scaled(random, model.cubeMs, model.jitter);
      const front = board[x + 1]?.[z] ?? 0;
      count += front > height && chance(random, model.occludedMiss) ? height - 1 : height;
    });
  });
  return { count, time };
}

export interface CubeShown {
  board: unknown;
  input: { min: number; max: number };
}

// plan(shown, now, rejected) returns { at, value }: the next submission. `rejected` lists the numbers already judged
// wrong for this board; the lock of the last one ends at now + lockMs.
export function createCubeReference(seed: number, model: CubeModel = cubeModel) {
  const random = randomSource(seed);
  return {
    plan(
      shown: CubeShown,
      now: Millis,
      rejected: readonly number[] = [],
    ): { at: Millis; value: number } {
      const clamp = (value: number): number =>
        Math.max(shown.input.min, Math.min(shown.input.max, value));
      let elapsed = 0;
      let value = 0;
      for (let pass = 0; pass < 8; pass += 1) {
        const { count, time } = countCubes(shown.board as number[][], random, model);
        elapsed += time;
        value = clamp(count);
        if (!rejected.includes(value)) break;
      }
      const ready = rejected.length ? Math.max(now + elapsed, now + model.lockMs) : now + elapsed;
      return { at: ready + scaled(random, model.entryMs, model.jitter), value };
    },
  };
}

interface Slide {
  duration: number;
  grids?: { cells: { image?: string }[] }[];
}
interface QuizView {
  stage?: string;
  flagTiebreak?: string;
  players?: { bot: boolean }[];
  round?: number;
  startedAt?: number;
  answerUntil?: number;
  submitted?: boolean;
  lockedUntil?: number;
  puzzle?: {
    phase?: string;
    board?: number[][];
    memory?: Slide[];
    grids?: { cells: { image?: string; action?: string }[] }[];
    input: { min: number; max: number };
  };
}

// The flags shown during observation, as images, with how often each was shown.
function exposures(memory: readonly Slide[]): Map<string, number> {
  const seen = new Map<string, number>();
  for (const slide of memory) {
    for (const cell of (slide.grids ?? []).flatMap((grid) => grid.cells)) {
      if (cell.image) seen.set(cell.image, (seen.get(cell.image) ?? 0) + 1);
    }
  }
  return seen;
}

// plan(shown, readyAt, closeAt) returns { picks: [{ at, value }] }: each pick and when it is made.
export interface FlagShown {
  memory: readonly Slide[];
  grids: { cells: { image?: string; action?: string }[] }[];
  input: { max: number };
}
export function createFlagReference(seed: number, model: FlagModel = flagModel) {
  const random = randomSource(seed);
  return {
    plan(
      shown: FlagShown,
      readyAt: Millis,
      closeAt: Millis = Infinity,
    ): { picks: { at: Millis; value: string }[] } {
      const seen = exposures(shown.memory);
      const store = Math.min(1, model.capacity / Math.max(1, seen.size));
      const remembered = new Set(
        [...seen]
          .filter(([, count]) => chance(random, 1 - (1 - store) ** count))
          .map(([image]) => image),
      );
      const choices = shown.grids
        .flatMap((grid) => grid.cells)
        .filter((cell) => cell.action !== undefined);
      const known = random.shuffle(
        choices.filter((cell) => cell.image && remembered.has(cell.image)),
      );
      const others = random.shuffle(
        choices.filter((cell) => !(cell.image && remembered.has(cell.image))),
      );
      const chosen = [...known, ...others]
        .slice(0, shown.input.max)
        .map((cell) => required(cell.action, 'pick'));
      let at = readyAt + model.readMs;
      const picks: { at: Millis; value: string }[] = [];
      for (const value of chosen) {
        at += model.pickMs;
        if (at > closeAt) break;
        picks.push({ at, value });
      }
      return { picks };
    },
  };
}

// ---- The seats of the room flow: the models above behind the engine's view and its answer requests -----------

/**
 * Cube Count seat. It counts the shown board once per puzzle and submits at the planned time. When the engine still
 * shows the board open to it after it submitted, the count was wrong: it recounts from that moment on, never
 * repeating a rejected number, and the 20-second lock bounds the next submission.
 */
export function createCubeSeatReference(_seat: number, seed: number): Reference {
  const cube = createCubeReference(seed);
  let round = -1;
  let rejected: number[] = [];
  let pending: { at: Millis; value: number } | undefined;
  let sent = false;
  return {
    plan(raw: unknown, now: Millis): Plan | null {
      const view = raw as QuizView;
      const board = view.puzzle?.board;
      if (view.stage !== 'question' || !board || view.puzzle === undefined) {
        sent = false;
        return null;
      }
      if (view.round !== round) {
        round = view.round ?? 0;
        rejected = [];
        pending = undefined;
        sent = false;
      }
      if (view.submitted) return null;
      if (sent && pending) {
        rejected.push(pending.value);
        pending = undefined;
        sent = false;
      }
      pending ??= cube.plan({ board, input: view.puzzle.input }, now, rejected);
      const plan = pending;
      if (plan.at <= now) sent = true;
      return { at: plan.at, move: { request: 'answer', round, value: plan.value } };
    },
  };
}

/**
 * Flags seat. When the observation is over and the answer grid shows, it plans every pick of the round once and
 * marks them one at a time as drafts; the draft is the answer when the window closes. The host seat then moves the
 * room on to the next round.
 */
export function createFlagSeatReference(seat: number, seed: number): Reference {
  const flags = createFlagReference(seed);
  let observed: { round: number; memory: readonly Slide[]; readyAt: number } | undefined;
  let planned: { round: number; picks: { at: Millis; value: string }[]; made: number } | undefined;
  return {
    plan(raw: unknown, now: Millis): Plan | null {
      const view = raw as QuizView;
      const puzzle = view.puzzle;
      const round = view.round ?? 0;
      // The room's host, the first seat that is not a computer, moves the room on once a round is graded.
      if (view.stage === 'reveal') {
        const host = (view.players ?? []).slice(0, seat).every((player) => player.bot);
        return host ? { at: now, move: { request: 'next', round } } : null;
      }
      if (view.stage !== 'question' || !puzzle || view.flagTiebreak === 'watching') return null;
      if (puzzle.phase === 'observe') {
        observed = {
          round,
          memory: puzzle.memory ?? [],
          readyAt:
            (view.startedAt ?? 0) +
            (puzzle.memory ?? []).reduce((total, slide) => total + slide.duration, 0),
        };
        return null;
      }
      if (puzzle.phase !== 'choose' || view.submitted || observed?.round !== round) return null;
      if (planned?.round !== round) {
        const { picks } = flags.plan(
          {
            memory: observed.memory,
            grids: puzzle.grids ?? [],
            input: { max: puzzle.input.max },
          },
          observed.readyAt,
          view.answerUntil ?? Infinity,
        );
        planned = { round, picks, made: 0 };
      }
      const next = planned.picks[planned.made];
      if (!next) return null;
      const index = planned.made;
      if (next.at <= now) planned.made += 1;
      return {
        at: next.at,
        move: {
          request: 'draft',
          round,
          value: planned.picks.slice(0, index + 1).map((pick) => pick.value),
        },
      };
    },
  };
}
