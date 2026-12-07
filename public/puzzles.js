import { GAME_LEVEL_IDS, LEVEL_LABELS, levelValues } from "./game-levels.js";

export const GAME_ID = "cube-count";
export const ROUND_OPTIONS = [3, 5, 7];
export const ROTATION_MS = 12000;
export const MAX_GUESS = 99;

// Board size, height and cube count come from the shared level table (GAMES-21).
export const DIFFICULTIES = Object.freeze(Object.fromEntries(GAME_LEVEL_IDS.map(level => {
  const { size, height, cubes: [min, max] } = levelValues(GAME_ID, level);
  return [level, Object.freeze({ label: LEVEL_LABELS[level], size, height, min, max })];
})));

function randomFromSeed(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function connectsToLayer(board, row, column, level) {
  const rowExtent = board[row];
  const columnExtent = board.map(current => current[column]);
  const contiguous = (line, cell) => !line.some(value => value >= level) ||
    line[cell - 1] >= level || line[cell + 1] >= level;
  return contiguous(rowExtent, column) && contiguous(columnExtent, row);
}

function createPuzzle(random, { size, height, min, max }) {
  const count = min + Math.floor(random() * (max - min + 1));
  const board = Array.from({ length: size }, () => Array(size).fill(0));
  const middle = Math.floor(size / 2);
  board[middle][middle] = 1;

  for (let added = 1; added < count; added += 1) {
    const extensions = [];
    const taller = [];
    for (let x = 0; x < size; x += 1) {
      for (let z = 0; z < size; z += 1) {
        const current = board[x][z];
        // A contiguous footprint at each height leaves a clear view of every column from an axis.
        if (current === height || !connectsToLayer(board, x, z, current + 1)) continue;
        if (current > 0) {
          taller.push([x, z]);
          continue;
        }
        const walls = [board[x - 1]?.[z], board[x + 1]?.[z], board[x][z - 1], board[x][z + 1]];
        if (walls.some(Boolean)) extensions.push([x, z]);
      }
    }
    const choices = extensions.length && (!taller.length || random() < 0.48) ? extensions : taller;
    if (!choices.length) {
      const layerSize = size * size;
      const base = Math.floor(count / layerSize);
      const top = count % layerSize;
      return {
        board: board.map((row, x) => row.map((_, z) => base + Number(x * size + z < top))),
        answer: count,
      };
    }
    const [x, z] = choices[Math.floor(random() * choices.length)];
    board[x][z] += 1;
  }
  return { board, answer: count };
}

function cubeKey(board) {
  const last = board.length - 1;
  const views = [
    board,
    board.map((row, x) => row.map((_, z) => board[last - z][x])),
    board.map((row, x) => row.map((_, z) => board[last - x][last - z])),
    board.map((row, x) => row.map((_, z) => board[z][last - x])),
  ];
  return views.map(view => view.flat().join("")).sort()[0];
}

export function createQuiz(seed, { rounds, difficulty, cubeHistory = [] }) {
  const random = randomFromSeed(seed);
  return Array.from({ length: rounds }, () => {
    let puzzle = createPuzzle(random, DIFFICULTIES[difficulty]);
    let key = cubeKey(puzzle.board);
    for (let attempt = 0; cubeHistory.includes(key) && attempt < 8; attempt += 1) {
      puzzle = createPuzzle(random, DIFFICULTIES[difficulty]);
      key = cubeKey(puzzle.board);
    }
    cubeHistory.push(key);
    if (cubeHistory.length > 24) cubeHistory.shift();
    return puzzle;
  });
}
