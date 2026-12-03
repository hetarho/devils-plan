import { createQuiz as generateCubes, GAME_ID, MAX_GUESS } from "../public/puzzles.js";
import { challenge, number, randomSource, memoryDuration, validAnswer } from "./toolkit.mjs";
import { flagMemory } from "./flags.mjs";

export function createGameQuiz(game, seed, settings) {
  if (game === GAME_ID) {
    return generateCubes(seed, settings).map(({ board, answer }) => {
      const puzzle = challenge("큐브는 모두 몇 개일까요?", number(1, MAX_GUESS), answer, {
        explanation: `전체 큐브 ${answer}개`,
      });
      puzzle.view.board = board;
      return puzzle;
    });
  }
  if (game !== "flag-memory") throw new RangeError("Unsupported observation game: " + game);
  const random = randomSource(seed);
  const history = settings.flagHistory ?? [];
  return Array.from({ length: settings.rounds }, () => flagMemory(random, settings.difficulty, history));
}

export { memoryDuration, validAnswer };
