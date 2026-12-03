import { botLevel } from "./bot-level.mjs";
import { randomSource } from "./toolkit.mjs";

const profiles = {
  easy: { cube: [12000, 18000], quiz: [2500, 5500], accuracy: 43, error: 6 },
  normal: { cube: [9000, 15000], quiz: [1800, 4200], accuracy: 66, error: 4 },
  hard: { cube: [6500, 11500], quiz: [1300, 3200], accuracy: 84, error: 2 },
};

function wrongNumber(input, sample, random, error) {
  const difference = random.int(1, error);
  const offset = random.pick([-difference, difference]);
  const clamp = value => Math.max(input.min, Math.min(input.max, value));
  const guess = clamp(sample + offset);
  return guess === sample ? clamp(sample - offset) : guess;
}

function guess({ view, sample }, random, profile) {
  const { input } = view;
  if (random.int(1, 100) <= profile.accuracy) return sample;
  if (input.mode === "number") return wrongNumber(input, sample, random, profile.error);
  return random.shuffle(input.options).slice(0, sample.length).map(option => option.value);
}

export function planBotAnswers(players, puzzle, difficulty, seed, readyAt) {
  const random = randomSource(seed);
  const queue = [];
  for (const player of players) {
    const { id, bot } = player;
    if (!bot) continue;
    const profile = profiles[botLevel(player, difficulty)];
    if (puzzle.view.board) {
      const at = readyAt + random.int(...profile.cube);
      if (random.int(1, 100) > profile.accuracy) queue.push({
        id, at: at - 1600, value: wrongNumber(puzzle.view.input, puzzle.sample, random, profile.error),
      });
      queue.push({ id, at, value: puzzle.sample });
    } else {
      const at = readyAt + random.int(...profile.quiz);
      queue.push({ id, at, value: guess(puzzle, random, profile) });
    }
  }
  return queue.sort((first, second) => first.at - second.at);
}
