import { botLevel, levelTable } from "./bot-level.mjs";
import { randomSource } from "./toolkit.mjs";

// `cube` (ms) and `cubeAccuracy` (%) set Cube Count answers; `quiz` (ms) and `flagAccuracy` (%) set Flags Around the World picks.
// Rooms with a retry lock use `roomCube` when set. Preset rounds use `cube`.
// `normal` is calibrated against the reference players of games/calibration/reference-quiz.mjs (GAMES-20, T087).
const profiles = levelTable({
  beginner: { cube: [16000, 24500], roomCube: [18500, 28500], quiz: [3400, 7500], cubeAccuracy: 20, flagAccuracy: 20, error: 8 },
  easy: { cube: [12000, 18000], roomCube: [17500, 27500], quiz: [2500, 5500], cubeAccuracy: 43, flagAccuracy: 43, error: 6 },
  normal: { cube: [9000, 15000], roomCube: [17000, 27000], quiz: [1800, 4200], cubeAccuracy: 66, flagAccuracy: 81, error: 4 },
  hard: { cube: [6500, 11500], quiz: [1300, 3200], cubeAccuracy: 84, flagAccuracy: 84, error: 2 },
  expert: { cube: [4200, 7500], quiz: [850, 2100], cubeAccuracy: 95, flagAccuracy: 95, error: 1 },
});

function wrongNumber(input, sample, random, error) {
  const difference = random.int(1, error);
  const offset = random.pick([-difference, difference]);
  const clamp = value => Math.max(input.min, Math.min(input.max, value));
  const guess = clamp(sample + offset);
  return guess === sample ? clamp(sample - offset) : guess;
}

function guess({ view, sample }, random, profile) {
  const { input } = view;
  if (input.mode === "number") {
    return random.int(1, 100) <= profile.cubeAccuracy ? sample : wrongNumber(input, sample, random, profile.error);
  }
  // Each pick is remembered or guessed on its own, so a computer scores partial hits like a person does.
  const known = random.shuffle(sample);
  const unknown = random.shuffle(input.options.map(option => option.value).filter(value => !sample.includes(value)));
  return Array.from({ length: input.max }, () => (
    known.length && (random.int(1, 100) <= profile.flagAccuracy || !unknown.length) ? known.pop() : unknown.pop()
  ));
}

export function planBotAnswers(players, puzzle, difficulty, seed, readyAt, cubeLock = 0) {
  const random = randomSource(seed);
  const queue = [];
  for (const player of players) {
    const { id, bot } = player;
    if (!bot) continue;
    const profile = profiles[botLevel(player, difficulty)];
    if (puzzle.view.board) {
      const time = cubeLock ? profile.roomCube ?? profile.cube : profile.cube;
      const at = readyAt + random.int(...time);
      // A computer that slips guesses wrong first. Without a lock the slip comes just ahead of its planned answer;
      // where a wrong guess locks the terminal, it answers again only after the lock has passed.
      const miss = random.int(1, 100) > profile.cubeAccuracy;
      const wait = cubeLock ? cubeLock + random.int(800, 4000) : 0;
      if (miss) queue.push({ id, at: cubeLock ? at : at - 1600, value: wrongNumber(puzzle.view.input, puzzle.sample, random, profile.error) });
      queue.push({ id, at: miss ? at + wait : at, value: puzzle.sample });
    } else {
      const at = readyAt + random.int(...profile.quiz);
      queue.push({ id, at, value: guess(puzzle, random, profile) });
    }
  }
  return queue.sort((first, second) => first.at - second.at);
}
