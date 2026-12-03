import { createQuiz as generateCubes, GAME_ID, MAX_GUESS } from "../public/puzzles.js";
import { challenge, number, randomSource, memoryDuration, validAnswer } from "./toolkit.mjs";
import { visualGames } from "./visual.mjs";
import { logicGames } from "./logic.mjs";
import { strategyGames } from "./strategy.mjs";
import { createEitherOrQuiz } from "./either-or.mjs";

const generators = { ...visualGames, ...logicGames, ...strategyGames };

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
  const random = randomSource(seed);
  if (game === "branch-choice") return createEitherOrQuiz(random, settings.rounds);
  return Array.from({ length: settings.rounds }, (_, round) => generators[game](random, settings.difficulty, round));
}

export { memoryDuration, validAnswer };
