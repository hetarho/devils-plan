// Rectangle Count and Spot the Difference reference players (GAMES-20): bounded solving and memory models that stand
// in for an average player who has learned the rules. Each decides only from the view of its own seat (the shown grid,
// its target sum and the round line; the region states shown in observation and after the blank) and acts only
// through the moves that view offers: the buzzer control, the number entry, the ready and lock controls and an X mark. It imports nothing from the engines' bots and shares no code with them.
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
// Spot the Difference, a bounded memory model. Processing unit = one thing of the shown window held from
// observation: the state it is drawn in.
// - Capacity: 7 things, the span of about seven chunks (Miller 1956), one thing with its state as one chunk. A thing
//   is in the shown window when its base frame lies inside the window.
// - Attention order: a seeded shuffle of the things of the shown window for each scene. Encoding takes 4000 ms per
//   thing: naming what is drawn there and rehearsing it. It says it is ready once it holds 7 things, or when
//   observation ends.
// - Marking: after the blank it marks each held thing whose shown state now differs from the held one, at the place
//   where it changed (the person sees where; the manifest's box for the two states stands for that), 2500 ms per
//   mark. The dealer says how many places change and a wrong mark costs nothing, so it then fills the rest of the
//   view's mark limit with seeded points inside the window. It locks after the last mark or when the mark time runs
//   out.

import { spotLayerScene } from '../src/games/shared/spot-layer-deal.ts';
import { type SpotLayerPair, type SpotLayerScene } from '../src/games/shared/spot-layers.ts';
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
// The player holds `capacity` things of the shown window; the marks come from the view's limit.
export const spotModel = Object.freeze({ capacity: 7, encodeMs: 4000, markMs: 2500 });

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

/** The part of the Spot the Difference view the reference reads. */
interface SpotView {
  window: { x: number; y: number; w: number; h: number };
  states: number[] | null;
  marks: { x: number; y: number }[];
  limit: number;
}

const spotPairOf = (a: number, b: number) =>
  `${String(Math.min(a, b))}-${String(Math.max(a, b))}` as SpotLayerPair;

/** The things whose base frame lies inside the window, as indexes into the scene's things. */
function spotShownThings(scene: SpotLayerScene, window: SpotView['window']): number[] {
  return scene.things.flatMap((thing, index) => {
    const base = thing.states[0];
    if (!base) return [];
    const [x, y] = base.at;
    const [, , w, h] = base.frame;
    const x0 = (x / scene.size) * 1000;
    const y0 = (y / scene.size) * 1000;
    const x1 = ((x + w) / scene.size) * 1000;
    const y1 = ((y + h) / scene.size) * 1000;
    const inside =
      x0 >= window.x && y0 >= window.y && x1 <= window.x + window.w && y1 <= window.y + window.h;
    return inside ? [index] : [];
  });
}

export function createSpotReference(_seat: number, seed: number): Reference {
  const model = spotModel;
  const random = randomSource(seed);
  // A new scene starts with the first observation view after any other phase.
  let observing = false;
  let held: Map<number, number> | null = null;
  let scene: SpotLayerScene | undefined;
  let readyAt = 0;
  let marks: { x: number; y: number }[] | null = null;
  let markStart = 0;
  return {
    plan(raw, now) {
      const view = raw as RaceView & { spot?: SpotView & { scene: string } };
      const { spot } = view;
      if (view.phase !== 'observe') observing = false;
      if (view.phase === 'observe') {
        const ready = findControl(view, 'ready');
        if (!ready || !spot?.states) return null;
        if (!observing) {
          observing = true;
          // The player keeps the states of `capacity` things of the shown window in mind.
          scene = spotLayerScene(spot.scene);
          const shown = scene ? spotShownThings(scene, spot.window) : [];
          const order = random.shuffle(shown).slice(0, model.capacity);
          held = new Map(order.map((thing) => [thing, spot.states?.[thing] ?? 0]));
          readyAt = now + model.encodeMs * order.length;
          marks = null;
        }
        return { at: Math.max(now, readyAt), move: ready };
      }
      if (view.phase !== 'mark' || !spot?.states || !held || !scene) return null;
      const lock = findControl(view, 'lock');
      if (!lock) return null;
      if (!marks) {
        // A remembered thing that now looks different is marked where it changed; the rest of the marks go to
        // seeded points inside the window.
        const changed = [...held].flatMap(([thing, state]) => {
          const now = spot.states?.[thing] ?? state;
          const box = scene?.things[thing]?.places[spotPairOf(state, now)];
          return now === state || !box
            ? []
            : [{ x: Math.round(box[0] + box[2] / 2), y: Math.round(box[1] + box[3] / 2) }];
        });
        const { window } = spot;
        const rest = Array.from({ length: Math.max(0, spot.limit - changed.length) }, () => ({
          x: window.x + random.int(0, Math.max(0, window.w - 1)),
          y: window.y + random.int(0, Math.max(0, window.h - 1)),
        }));
        marks = [...changed, ...rest].slice(0, spot.limit);
        markStart = now;
      }
      const next = marks[spot.marks.length];
      if (next === undefined) return { at: now, move: lock };
      const at = markStart + model.markMs * (spot.marks.length + 1);
      if (view.dueAt != null && Number.isFinite(view.dueAt) && at >= view.dueAt) {
        return { at: now, move: lock };
      }
      return { at: Math.max(now, at), move: { type: 'mark', ...next } };
    },
  };
}
