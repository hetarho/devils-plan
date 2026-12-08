import { describe, expect, it } from 'vitest';
import engine, { countRectangles, type RectState } from '../../src/games/rect-sum.ts';
import {
  GAME_LEVEL_IDS,
  levelRows,
  levelValues,
  RECT_ANSWER_LIMIT,
  RECT_IRREGULAR_BOX,
  type GameLevel,
} from '../../src/levels.ts';
import { createRng, int } from '../../src/rng.ts';

// T208: Count the Rectangles plays five steps, the fifth an irregular board with holes and trap targets (GAMES-10).

const seats = [
  { name: 'seat0', bot: false },
  { name: 'seat1', bot: true },
];
const deal = (level: GameLevel, seed: number): RectState =>
  engine.create({ difficulty: level }, seed, seats, 0).state;

/** Every rectangle summed cell by cell, the reference the prefix sums must match. */
function bruteCount(numbers: number[], holes: number[], size: number, target: number): number {
  const cut = new Set(holes);
  let hits = 0;
  for (let top = 0; top < size; top += 1) {
    for (let bottom = top; bottom < size; bottom += 1) {
      for (let left = 0; left < size; left += 1) {
        for (let right = left; right < size; right += 1) {
          let total = 0;
          let holed = false;
          for (let row = top; row <= bottom; row += 1) {
            for (let col = left; col <= right; col += 1) {
              holed ||= cut.has(row * size + col);
              total += numbers[row * size + col] ?? 0;
            }
          }
          if (!holed && total === target) hits += 1;
        }
      }
    }
  }
  return hits;
}

/** A board drawn as rows: `#` a hole, `.` a blank, a digit or `-digit` a number separated by spaces. */
function board(rows: string[]): { numbers: number[]; holes: number[]; size: number } {
  const cells = rows.map((row) => row.trim().split(/\s+/));
  const size = cells.length;
  const flat = cells.flat();
  return {
    size,
    numbers: flat.map((cell) => (cell === '#' || cell === '.' ? 0 : Number(cell))),
    holes: flat.flatMap((cell, index) => (cell === '#' ? [index] : [])),
  };
}

const connected = (state: RectState): boolean => {
  const size = state.size;
  const holes = new Set(state.holes);
  const open = Array.from({ length: size * size }, (_, index) => index).filter(
    (index) => !holes.has(index),
  );
  const seen = new Set(open.slice(0, 1));
  const queue = open.slice(0, 1);
  for (let cell = queue.pop(); cell !== undefined; cell = queue.pop()) {
    const row = Math.floor(cell / size);
    const col = cell % size;
    const near = [
      row > 0 ? cell - size : -1,
      row < size - 1 ? cell + size : -1,
      col > 0 ? cell - 1 : -1,
      col < size - 1 ? cell + 1 : -1,
    ];
    for (const next of near) {
      if (next >= 0 && !holes.has(next) && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen.size === open.length;
};

describe('Count the Rectangles steps', () => {
  it('holds the GAMES-10 values at every step', () => {
    expect(GAME_LEVEL_IDS.map((level) => levelValues('rect-sum', level))).toEqual([
      { size: 3, numbers: [1, 4], blank: 0, negative: false, holes: false },
      { size: 4, numbers: [1, 4], blank: 50, negative: false, holes: false },
      { size: 6, numbers: [1, 4], blank: 40, negative: false, holes: false },
      { size: 6, numbers: [1, 9], blank: 40, negative: false, holes: false },
      { size: '불규칙', numbers: [1, 9], blank: 60, negative: true, holes: true },
    ]);
    expect(levelRows('rect-sum', '5').rows.map((row) => row.text)).toEqual([
      '불규칙',
      '1~9',
      '60%',
      '있음',
      '있음',
    ]);
    expect(levelRows('rect-sum', 'random').rows[0]?.text).toBe('3×3~6×6 / 불규칙');
  });

  it('counts hand-made boards: a hole is never inside a rectangle and a blank is 0', () => {
    const blank = board(['. .', '. .']);
    expect(countRectangles(blank.numbers, [], 2, 0)).toBe(9);
    const holed = board(['# .', '. .']);
    expect(countRectangles(holed.numbers, holed.holes, holed.size, 0)).toBe(5);
    // By hand, 0: the two blanks, 1 -1, 1 -1 . and the column 2 -2. 1: the 1, -2 3, . -2 3 and the column -1 2.
    const signed = board(['1 -1 .', '# 2 #', '. -2 3']);
    expect(countRectangles(signed.numbers, signed.holes, signed.size, 0)).toBe(5);
    expect(countRectangles(signed.numbers, signed.holes, signed.size, 1)).toBe(4);
    expect(countRectangles(signed.numbers, signed.holes, signed.size, 3)).toBe(1);
  });

  it('reproduces an episode 1 style board: two 1s, target 0, answer 114', () => {
    const episode = board([
      '# # # . . # #',
      '# # 1 . . . #',
      '# . . . . . .',
      '. . . # # . .',
      '. . . . . 1 .',
      '# . . . . # #',
      '# # # . # # #',
    ]);
    expect(49 - episode.holes.length).toBe(29);
    expect(countRectangles(episode.numbers, episode.holes, episode.size, 0)).toBe(114);
  });

  it('matches brute force on 500 random boards up to 8×8 with holes', () => {
    const rng = createRng(208);
    for (let round = 0; round < 500; round += 1) {
      const size = int(rng, 1, 8);
      const numbers = Array.from({ length: size * size }, () =>
        int(rng, 1, 3) === 1 ? 0 : int(rng, -9, 9),
      );
      const holes = Array.from({ length: size * size }, (_, index) => index).filter(
        () => int(rng, 1, 5) === 1,
      );
      const target = int(rng, -6, 12);
      expect(countRectangles(numbers, holes, size, target), `board ${String(round)}`).toBe(
        bruteCount(numbers, holes, size, target),
      );
    }
  });

  it('deals the square steps with their size, numbers and no holes', () => {
    for (const level of ['1', '2', '4'] as const) {
      const { size, numbers } = levelValues('rect-sum', level);
      const top = (numbers as readonly [number, number])[1];
      for (let seed = 1; seed <= 40; seed += 1) {
        const state = deal(level, seed);
        expect(state.size).toBe(size);
        expect(state.holes).toEqual([]);
        expect(state.numbers.every((value) => value >= 0 && value <= top)).toBe(true);
        expect(state.answer).toBe(bruteCount(state.numbers, [], state.size, state.target));
      }
    }
    expect(deal('1', 3).numbers.every((value) => value > 0)).toBe(true);
    const fours = Array.from({ length: 40 }, (_, seed) => deal('4', seed + 1).numbers).flat();
    expect(Math.max(...fours)).toBe(9);
  });

  it('deals step 5 as about thirty connected cells in a 7×7 box, with a trap in about one board of five', () => {
    let traps = 0;
    let cells = 0;
    let negatives = 0;
    let numbers = 0;
    // A room seeds each game with a uniform 32-bit draw; consecutive small seeds would start alike.
    const seeds = createRng(5208);
    for (let round = 1; round <= 200; round += 1) {
      const seed = int(seeds, 0, 2 ** 32 - 1);
      const state = deal('5', seed);
      const open = 49 - (state.holes?.length ?? 0);
      expect(state.size).toBe(RECT_IRREGULAR_BOX);
      expect(open).toBeGreaterThanOrEqual(27);
      expect(open).toBeLessThanOrEqual(34);
      expect(connected(state), `seed ${String(seed)}`).toBe(true);
      for (const hole of state.holes ?? []) expect(state.numbers[hole]).toBe(0);
      expect(state.answer).toBe(
        bruteCount(state.numbers, state.holes ?? [], state.size, state.target),
      );
      cells += open;
      const values = state.numbers.filter((value) => value);
      numbers += values.length;
      negatives += values.filter((value) => value < 0).length;
      if (state.answer === 0 || (state.target === 0 && state.answer > 50)) traps += 1;
    }
    expect(cells / 200).toBeGreaterThan(28);
    expect(cells / 200).toBeLessThan(32);
    expect(negatives / numbers).toBeGreaterThan(0.25);
    expect(negatives / numbers).toBeLessThan(0.42);
    expect(traps).toBeGreaterThanOrEqual(25);
    expect(traps).toBeLessThanOrEqual(65);
  });

  it('keeps the answer limit above every board rectangle count', () => {
    for (const level of GAME_LEVEL_IDS) {
      const side = deal(level, 1).size;
      expect((side * (side + 1)) ** 2 / 4).toBeLessThanOrEqual(RECT_ANSWER_LIMIT);
      const entry = engine.view(deal(level, 1), 0).entry as { max?: number } | undefined;
      expect(entry?.max ?? RECT_ANSWER_LIMIT).toBe(RECT_ANSWER_LIMIT);
    }
  });

  it('draws a hole with the hole tone and no number', () => {
    const state = deal('5', 7);
    const cells = (engine.view(state, 0).boards as { cells: Record<string, unknown>[] }[])[0]
      ?.cells;
    expect(cells).toHaveLength(49);
    for (const [index, cell] of (cells ?? []).entries()) {
      if (state.holes?.includes(index)) expect(cell).toEqual({ tone: 'hole', ariaLabel: '구멍' });
      else expect(cell.tone).toBeUndefined();
    }
  });
});
