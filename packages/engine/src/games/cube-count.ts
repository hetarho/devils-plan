// Cube Count (큐브 세기), ported from the cube generator of public/puzzles.js and the quiz flow of server.mjs
// (ARCH-7, ARCH-13): one assembly turns at a constant rate, seats enter the total cube count, a wrong guess locks
// the seat for 20 seconds, and the board closes once all but one seat has solved it (PLAY-6).

import { DEFAULT_GAME_LEVEL, DIFFICULTIES, toGameLevel, type CubeDifficulty } from '../levels.ts';
import { createRng, int, type RngState } from '../rng.ts';
import { challenge, numberInput } from '../toolkit.ts';
import { observationEngine, type ObservationPuzzle } from './shared/observation.ts';

export const ENGINE_VERSION = 1;
/** The largest total a seat can enter up to step 3; a step whose assembly is bigger raises it to its own maximum. */
export const MAX_GUESS = 99;

type Board = number[][];

/** A uniform float in [0, 1) from the seeded source, the legacy `randomFromSeed` sequence. */
const random = (rng: RngState): number => int(rng, 0, 2 ** 32 - 1) / 2 ** 32;

function connectsToLayer(board: Board, row: number, column: number, level: number): boolean {
  const rowExtent = board[row] ?? [];
  const columnExtent = board.map((current) => current[column] ?? 0);
  const contiguous = (line: number[], cell: number): boolean =>
    !line.some((value) => value >= level) ||
    (line[cell - 1] ?? 0) >= level ||
    (line[cell + 1] ?? 0) >= level;
  return contiguous(rowExtent, column) && contiguous(columnExtent, row);
}

const at = (board: Board, x: number, z: number): number => board[x]?.[z] ?? 0;

function setHeight(board: Board, x: number, z: number, height: number): void {
  const row = board[x];
  if (row) row[z] = height;
}

function createPuzzle(
  rng: RngState,
  { size, height, min, max }: CubeDifficulty,
): { board: Board; answer: number } {
  const count = min + Math.floor(random(rng) * (max - min + 1));
  const board: Board = Array.from({ length: size }, () => Array<number>(size).fill(0));
  const middle = Math.floor(size / 2);
  setHeight(board, middle, middle, 1);

  for (let added = 1; added < count; added += 1) {
    const extensions: [number, number][] = [];
    const taller: [number, number][] = [];
    for (let x = 0; x < size; x += 1) {
      for (let z = 0; z < size; z += 1) {
        const current = at(board, x, z);
        // A contiguous footprint at each height leaves a clear view of every column from an axis.
        if (current === height || !connectsToLayer(board, x, z, current + 1)) continue;
        if (current > 0) {
          taller.push([x, z]);
          continue;
        }
        const walls = [
          at(board, x - 1, z),
          at(board, x + 1, z),
          at(board, x, z - 1),
          at(board, x, z + 1),
        ];
        if (walls.some(Boolean)) extensions.push([x, z]);
      }
    }
    const choices =
      extensions.length > 0 && (taller.length === 0 || random(rng) < 0.48) ? extensions : taller;
    if (!choices.length) {
      const layerSize = size * size;
      const base = Math.floor(count / layerSize);
      const top = count % layerSize;
      return {
        board: board.map((row, x) => row.map((_, z) => base + Number(x * size + z < top))),
        answer: count,
      };
    }
    const [x, z] = choices[Math.floor(random(rng) * choices.length)] ?? [middle, middle];
    setHeight(board, x, z, at(board, x, z) + 1);
  }
  return { board, answer: count };
}

/** The same assembly seen from any of its four sides has the same key. */
function cubeKey(board: Board): string {
  const last = board.length - 1;
  const views = [
    board,
    board.map((row, x) => row.map((_, z) => at(board, last - z, x))),
    board.map((row, x) => row.map((_, z) => at(board, last - x, last - z))),
    board.map((row, x) => row.map((_, z) => at(board, z, last - x))),
  ];
  return views.map((view) => view.flat().join('')).sort()[0] ?? '';
}

/** The first assembly of a seed, as the legacy `createQuiz(seed, { rounds: 1 })[0]`; Either Or's cube stage uses it. */
export function cubePuzzle(seed: number, level: string): { board: Board; answer: number } {
  return createPuzzle(createRng(seed), DIFFICULTIES[toGameLevel(level) ?? DEFAULT_GAME_LEVEL]);
}

function quiz(
  seed: number,
  rounds: number,
  level: string,
  history: unknown[],
): ObservationPuzzle[] {
  const rng = createRng(seed);
  const difficulty = DIFFICULTIES[toGameLevel(level) ?? DEFAULT_GAME_LEVEL];
  const limit = Math.max(MAX_GUESS, difficulty.max);
  return Array.from({ length: rounds }, () => {
    let puzzle = createPuzzle(rng, difficulty);
    let key = cubeKey(puzzle.board);
    for (let attempt = 0; history.includes(key) && attempt < 8; attempt += 1) {
      puzzle = createPuzzle(rng, difficulty);
      key = cubeKey(puzzle.board);
    }
    history.push(key);
    if (history.length > 24) history.shift();
    const { board, answer } = puzzle;
    const built = challenge('큐브는 모두 몇 개일까요?', numberInput(1, limit), answer, {
      explanation: `전체 큐브 ${String(answer)}개`,
    });
    return { ...built, view: { ...built.view, board } };
  });
}

const engine = observationEngine({ id: 'cube-count', version: ENGINE_VERSION, quiz });

export default engine;
