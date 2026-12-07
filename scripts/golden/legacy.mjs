// The legacy engines as server.mjs calls them, behind one create/act/advance/view shape for the recorder.
import { GAME_ID } from "../../public/puzzles.js";
import { GAME_BY_ID, GOMOKU_ID, HEAVY_ID, ROULETTE_ID, WALL_ID } from "../../public/catalog.js";
import { matches } from "../../games/matches/registry.mjs";
import { advanceRoulette, createRoulette, playTurn, rouletteMoveError, rouletteView } from "../../games/roulette.mjs";
import { advanceGomoku, createGomoku, gomokuView, playGomoku } from "../../games/gomoku.mjs";
import { advanceWallBoard, createWallBoard, playWallBoard, wallBoardView } from "../../games/wall-board.mjs";
import { advanceHeavyTable, createHeavyTable, heavyTableView, playHeavyTable } from "../../games/heavy-table.mjs";

const unavailable = "지금은 이 행동을 할 수 없어요. 내 차례와 화면에 표시된 선택지를 확인해 주세요.";

const dedicated = {
  [ROULETTE_ID]: {
    create: s => createRoulette(s.players, s.seed, s.botDifficulty, s.now, s.pieces),
    act(game, id, move, now, reject) {
      if (game.seats[game.current]?.id !== id) return reject("내 차례에만 도구를 쓸 수 있어요.");
      const error = rouletteMoveError(game, move);
      if (error) return reject(error);
      playTurn(game, move, now);
      return true;
    },
    advance: advanceRoulette,
    view: rouletteView,
  },
  [GOMOKU_ID]: {
    create: s => createGomoku(s.players, s.seed, s.botDifficulty, s.now, s.pieces),
    act: playGomoku, advance: advanceGomoku, view: gomokuView,
  },
  [WALL_ID]: {
    create: s => createWallBoard(s.players, s.seed, s.botDifficulty, s.now, s.pieces),
    act: playWallBoard, advance: advanceWallBoard, view: wallBoardView,
  },
  [HEAVY_ID]: {
    create: s => createHeavyTable(s.players, s.seed, s.difficulty, s.botDifficulty, s.now, s.pieces),
    act: playHeavyTable, advance: advanceHeavyTable, view: heavyTableView,
  },
};

// The observation games run inside the server.mjs room flow, so they are recorded through a room (room/record.mjs).
const observation = new Set([GAME_ID, "flag-memory"]);

/** Every catalogue game the recorder can reach, with its seat range. */
export const legacyGames = new Map([...GAME_BY_ID.values()]
  .map(game => [game.id, { rules: matches.get(game.id) ?? dedicated[game.id], room: observation.has(game.id),
    minSeats: game.minSeats, maxSeats: game.seats }])
  .filter(([, entry]) => entry.rules || entry.room));

export { unavailable };
