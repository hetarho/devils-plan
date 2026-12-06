// Cube Count and Flags Around the World reference players (GAMES-20): bounded solving models that stand in for an
// average player who has learned the rules. Each decides only from what its seat is shown: the cube board of the
// puzzle view (`view.board`, `view.input`) and the flag images of the observation slides and the answer grid
// (`view.memory`, `view.grids`). They never read `puzzle.sample` or the solution, and share no code with the bots.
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

import { randomSource } from "../toolkit.mjs";

export const cubeModel = Object.freeze({
  orientMs: 3000, columnMs: 600, cubeMs: 300, jitter: .25, entryMs: 1500, occludedMiss: .1, lockMs: 20000,
});
export const flagModel = Object.freeze({ capacity: 4, readMs: 1000, pickMs: 2500 });

const chance = (random, probability) => random.int(1, 10000) <= Math.round(probability * 10000);
const scaled = (random, ms, jitter) => Math.round(ms * (1 - jitter + random.int(0, 1000) / 1000 * 2 * jitter));

// One pass over the board: the count it reads and the time the pass takes.
export function countCubes(board, random, model = cubeModel) {
  let count = 0;
  let time = scaled(random, model.orientMs, model.jitter);
  board.forEach((row, x) => row.forEach((height, z) => {
    if (!height) return;
    time += scaled(random, model.columnMs, model.jitter);
    for (let cube = 0; cube < height; cube += 1) time += scaled(random, model.cubeMs, model.jitter);
    const front = board[x + 1]?.[z] ?? 0;
    count += front > height && chance(random, model.occludedMiss) ? height - 1 : height;
  }));
  return { count, time };
}

// plan(view, now, rejected) returns { at, value }: the next submission. `rejected` lists the numbers already judged
// wrong for this board; the lock of the last one ends at now + lockMs.
export function createCubeReference(seed, model = cubeModel) {
  const random = randomSource(seed);
  return {
    plan(view, now, rejected = []) {
      const clamp = value => Math.max(view.input.min, Math.min(view.input.max, value));
      let elapsed = 0;
      let value;
      for (let pass = 0; pass < 8; pass += 1) {
        const { count, time } = countCubes(view.board, random, model);
        elapsed += time;
        value = clamp(count);
        if (!rejected.includes(value)) break;
      }
      const ready = rejected.length ? Math.max(now + elapsed, now + model.lockMs) : now + elapsed;
      return { at: ready + scaled(random, model.entryMs, model.jitter), value };
    },
  };
}

// The flags shown during observation, as images, with how often each was shown.
function exposures(view) {
  const seen = new Map();
  for (const slide of view.memory ?? []) {
    for (const cell of (slide.grids ?? []).flatMap(grid => grid.cells)) {
      if (cell.image) seen.set(cell.image, (seen.get(cell.image) ?? 0) + 1);
    }
  }
  return seen;
}

// plan(view, readyAt, closeAt) returns { picks: [{ at, value }] }: each pick and when it is made.
export function createFlagReference(seed, model = flagModel) {
  const random = randomSource(seed);
  return {
    plan(view, readyAt, closeAt = Infinity) {
      const seen = exposures(view);
      const store = Math.min(1, model.capacity / Math.max(1, seen.size));
      const remembered = new Set([...seen].filter(([, count]) => chance(random, 1 - (1 - store) ** count)).map(([image]) => image));
      const choices = (view.grids ?? []).flatMap(grid => grid.cells).filter(cell => cell.action !== undefined);
      const known = random.shuffle(choices.filter(cell => remembered.has(cell.image)));
      const others = random.shuffle(choices.filter(cell => !remembered.has(cell.image)));
      const chosen = [...known, ...others].slice(0, view.input.max).map(cell => cell.action);
      let at = readyAt + model.readMs;
      const picks = [];
      for (const value of chosen) {
        at += model.pickMs;
        if (at > closeAt) break;
        picks.push({ at, value });
      }
      return { picks };
    },
  };
}
