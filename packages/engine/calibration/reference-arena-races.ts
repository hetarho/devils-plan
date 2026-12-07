// Rectangle Count and Spot the Difference reference players (GAMES-20): bounded solving and memory models that stand
// in for an average player who has learned the rules. Each decides only from the view of its own seat (the shown grid,
// its target sum and the round line; the scene cells shown in observation and after the cover) and acts only through
// the moves that view offers: the buzzer control, the number entry, the ready and lock controls and a scene cell's
// mark action. It imports nothing from the engines' bots and shares no code with them.
// Ported from games/calibration/reference-arena-races.mjs.
//
// Model constants, fixed before the first baseline run and not changed to reach a target:
//
// Rectangle Count, a bounded solving model. Processing unit = one candidate rectangle checked against the target sum.
// - Order: top row, then left column, then bottom row, then right column, each ascending. For one top-left corner and
//   one bottom row the rectangle grows to the right with a running sum: each step adds the new column strip.
// - Time per candidate: 250 ms to move to it and compare, plus 350 ms per number in the new strip (a blank cell is 0 and
//   is skipped). Simple one-digit addition takes adults about 0.4–1 s (Ashcraft 1992); the running sum adds one strip.
// - Pruning, a rule a player who learned the rules sees: with no negative number on the grid, a running sum above the
//   target stops the growth to the right, and a one-column rectangle above the target stops the growth downward.
// - Each rectangle with the target sum is skipped (not counted) with chance 10%.
// - The board's whole solving time is scaled by one uniform factor between 0.75 and 1.25.
// - It buzzes when its count is done, while its seat may buzz, and calls the count 2000 ms after the buzz (typing).
//   A count done after another seat's buzz waits until the buzzer is free again. After a wrong call its seat is locked
//   for that grid, as the match rules say, and it waits for the next grid.
//
// Spot the Difference, a bounded memory model. Processing unit = one cell of the 4×4 scene held from observation: the
// prop on it and its direction, or that it is empty.
// - Capacity: 7 cells, the span of about seven chunks (Miller 1956), one cell with its prop and direction as one chunk.
// - Attention order: a seeded shuffle of the 16 cells for each scene. Encoding takes 4000 ms per cell: naming the prop
//   and its direction and rehearsing it. It says it is ready once it holds 7 cells, or when observation ends.
// - Marking: after the cover it marks each held cell whose shown state differs from the held one, 2500 ms per mark. The
//   dealer says five places change, and a wrong mark costs nothing, so it then fills the rest of its five marks with a
//   seeded guess among the cells it did not hold. It locks after five marks or when the mark time runs out.

import type { Reference } from './harness.ts';
import { randomSource, type Random } from './random.ts';

export interface RectModel {
  compareMs: number;
  addMs: number;
  skip: number;
  jitter: number;
  entryMs: number;
}

export const rectModel: Readonly<RectModel> = Object.freeze({
  compareMs: 250,
  addMs: 350,
  skip: 0.1,
  jitter: 0.25,
  entryMs: 2000,
});
export const spotModel = Object.freeze({ capacity: 7, encodeMs: 4000, markMs: 2500, marks: 5 });

const chance = (random: Random, probability: number): boolean =>
  random.int(1, 10000) <= Math.round(probability * 10000);
const scaled = (random: Random, ms: number, jitter: number): number =>
  Math.round(ms * (1 - jitter + (random.int(0, 1000) / 1000) * 2 * jitter));

type Move = Record<string, unknown>;
interface Control {
  action?: Move & { type?: string };
  disabled?: boolean;
}

/** The part of a race view the references read. */
interface RaceView {
  phase: string;
  dueAt?: number | null;
  groups?: { controls?: Control[] }[];
  entry?: { action: Move };
  results?: string[];
  boards?: {
    label?: string;
    columns: number;
    cells: { text?: string | number; sprite?: string; imageTurn?: number; action: Move }[];
  }[];
}

const controls = (view: RaceView): (Control & { action: Move & { type?: string } })[] =>
  (view.groups ?? [])
    .flatMap((group) => group.controls ?? [])
    .filter((control): control is Control & { action: Move & { type?: string } } =>
      Boolean(control.action && !control.disabled),
    );
const findControl = (view: RaceView, type: string): Move | undefined =>
  controls(view).find((control) => control.action.type === type)?.action;

// Counts the rectangles of a square grid whose sum is `target` the way the model does: the count it reaches and the
// time it takes, both from the seeded random source.
export function countRectangles(
  numbers: readonly number[],
  size: number,
  target: number,
  random: Random,
  model: Readonly<RectModel> = rectModel,
): { count: number; time: number } {
  const signed = numbers.some((value) => value < 0);
  let count = 0;
  let time = 0;
  for (let top = 0; top < size; top += 1) {
    for (let left = 0; left < size; left += 1) {
      for (let bottom = top; bottom < size; bottom += 1) {
        let running = 0;
        let first = true;
        for (let right = left; right < size; right += 1) {
          let strip = 0;
          let read = 0;
          for (let row = top; row <= bottom; row += 1) {
            const value = numbers[row * size + right] ?? 0;
            strip += value;
            if (value) read += 1;
          }
          running += strip;
          time += model.compareMs + model.addMs * read;
          if (running === target && !chance(random, model.skip)) count += 1;
          if (!signed && running > target) {
            if (first) bottom = size;
            break;
          }
          first = false;
        }
      }
    }
  }
  return { count, time: scaled(random, time, model.jitter) };
}

// Rectangle Count: the grid, its target and the round from the seat's view.
function readGrid(view: RaceView) {
  const board = view.boards?.[0];
  const target = Number(board?.label?.match(/합이 (-?\d+)인/)?.[1]);
  const round = view.results?.[0]?.match(/^(\d+)번째 문제/)?.[1];
  if (!board || !Number.isFinite(target) || !round) return null;
  return {
    round,
    target,
    size: board.columns,
    numbers: board.cells.map((cell) => Number(cell.text ?? 0)),
  };
}

export function createRectReference(_seat: number, seed: number): Reference {
  const model = rectModel;
  const random = randomSource(seed);
  let round: string | null = null;
  let solved: { count: number; at: number } | null = null;
  let buzzedAt: number | null = null;
  return {
    plan(raw, now) {
      const view = raw as RaceView;
      if (!['race', 'guess'].includes(view.phase)) return null;
      const grid = readGrid(view);
      if (!grid) return null;
      if (grid.round !== round) {
        round = grid.round;
        const { count, time } = countRectangles(
          grid.numbers,
          grid.size,
          grid.target,
          random,
          model,
        );
        solved = { count, at: now + time };
        buzzedAt = null;
      }
      if (!solved) return null;
      if (view.phase === 'guess') {
        if (!view.entry || buzzedAt === null) return null;
        return {
          at: Math.max(now, buzzedAt + model.entryMs),
          move: { ...view.entry.action, value: solved.count },
        };
      }
      const buzz = findControl(view, 'buzz');
      if (!buzz || buzzedAt !== null) return null;
      if (now < solved.at) return { at: solved.at, move: buzz };
      buzzedAt = now;
      return { at: now, move: buzz };
    },
  };
}

// Spot the Difference: a cell's shown state as one comparable string.
const cellState = (cell: { sprite?: string; imageTurn?: number }): string =>
  cell.sprite === undefined ? 'empty' : `${cell.sprite}/${String(cell.imageTurn ?? 0)}`;

export function createSpotReference(_seat: number, seed: number): Reference {
  const model = spotModel;
  const random = randomSource(seed);
  // A new scene starts with the first observation view after any other phase.
  let observing = false;
  let held: Map<number, string> | null = null;
  let readyAt = 0;
  let marks: number[] | null = null;
  let markStart = 0;
  return {
    plan(raw, now) {
      const view = raw as RaceView;
      const board = view.boards?.[0];
      if (view.phase !== 'observe') observing = false;
      if (view.phase === 'observe') {
        const ready = findControl(view, 'ready');
        if (!ready || !board) return null;
        if (!observing) {
          observing = true;
          const order = random
            .shuffle(board.cells.map((_cell, index) => index))
            .slice(0, model.capacity);
          held = new Map(order.map((cell) => [cell, cellState(board.cells[cell] ?? {})]));
          readyAt = now + model.encodeMs * order.length;
          marks = null;
        }
        return { at: Math.max(now, readyAt), move: ready };
      }
      if (view.phase !== 'mark' || !board || !held) return null;
      const lock = findControl(view, 'lock');
      if (!lock) return null;
      if (!marks) {
        const changed = [...held]
          .filter(([cell, state]) => cellState(board.cells[cell] ?? {}) !== state)
          .map(([cell]) => cell);
        const unheld = random.shuffle(
          board.cells.map((_cell, index) => index).filter((cell) => !held?.has(cell)),
        );
        marks = [...changed, ...unheld].slice(0, model.marks);
        markStart = now;
      }
      const placed = board.cells.flatMap((cell, index) => (cell.text === '×' ? [index] : []));
      const next = marks.find((cell) => !placed.includes(cell));
      if (next === undefined) return { at: now, move: lock };
      const at = markStart + model.markMs * (placed.length + 1);
      if (view.dueAt != null && Number.isFinite(view.dueAt) && at >= view.dueAt) {
        return { at: now, move: lock };
      }
      return { at: Math.max(now, at), move: board.cells[next]?.action ?? lock };
    },
  };
}
