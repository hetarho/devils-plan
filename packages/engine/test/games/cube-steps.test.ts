import { describe, expect, it } from 'vitest';
import { BOT_LEVEL_IDS, CUBE_PACE_BASE, cubePaceScale, planBotAnswers } from '../../src/bots.ts';
import engine, { cubePuzzle } from '../../src/games/cube-count.ts';
import { DIFFICULTIES, GAME_LEVEL_IDS } from '../../src/levels.ts';
import { challenge, numberInput } from '../../src/toolkit.ts';
import { SLOW_TIMEOUT } from '../timing.ts';

const SEEDS = 200;
// Consecutive small seeds start the generator's source near zero, so spread them over the range.
const seedOf = (index: number): number => Math.imul(index, 2654435761) >>> 0;
const ROWS = {
  '1': { size: 3, height: 2, min: 5, max: 9 },
  '2': { size: 4, height: 3, min: 13, max: 23 },
  '3': { size: 5, height: 4, min: 24, max: 38 },
  '4': { size: 7, height: 6, min: 70, max: 120 },
  '5': { size: 10, height: 10, min: 300, max: 400 },
} as const;

describe('cube count steps', () => {
  it('holds the five step rows of GAMES-10', () => {
    for (const level of GAME_LEVEL_IDS) {
      const { size, height, min, max } = DIFFICULTIES[level];
      expect({ size, height, min, max }).toEqual(ROWS[level]);
    }
  });

  it.each(GAME_LEVEL_IDS)('step %s deals in-range, solid assemblies', (level) => {
    const { size, height, min, max } = ROWS[level];
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const { board, answer } = cubePuzzle(seedOf(seed), level);
      expect(answer).toBeGreaterThanOrEqual(min);
      expect(answer).toBeLessThanOrEqual(max);
      expect(board).toHaveLength(size);
      expect(board.flat().reduce((sum, cell) => sum + cell, 0)).toBe(answer);
      expect(Math.max(...board.flat())).toBeLessThanOrEqual(height);
      // Columns are numbers filled to the base, so a height is whole and never negative.
      expect(board.flat().every((cell) => Number.isInteger(cell) && cell >= 0)).toBe(true);
    }
  });

  it('lets a seat enter any answer up to the step maximum', () => {
    for (const level of GAME_LEVEL_IDS) {
      const { state } = engine.create(
        { rounds: 1, difficulty: level },
        7,
        [{ id: 'a', name: 'A', bot: false }] as never,
        0,
      );
      const input = (state as unknown as { quiz: { view: { input: { max: number } } }[] }).quiz[0]
        ?.view.input;
      expect(input?.max).toBeGreaterThanOrEqual(ROWS[level].max);
    }
  });

  it('keeps its pace at and below the step 3 mean and slows above it', () => {
    expect(cubePaceScale(9)).toBe(1);
    expect(cubePaceScale(CUBE_PACE_BASE)).toBe(1);
    expect(cubePaceScale(310)).toBe(10);
  });

  it.each(BOT_LEVEL_IDS)(
    'a %s bot takes longer on bigger assemblies',
    (botDifficulty) => {
      const mean = (level: (typeof GAME_LEVEL_IDS)[number]): number => {
        let total = 0;
        for (let seed = 1; seed <= SEEDS; seed += 1) {
          const { board, answer } = cubePuzzle(seedOf(seed), level);
          const puzzle = challenge('?', numberInput(1, Math.max(99, ROWS[level].max)), answer);
          const [first] = planBotAnswers(
            [{ id: 'bot', bot: true, botDifficulty }],
            { ...puzzle, view: { ...puzzle.view, board } },
            'normal',
            seedOf(seed),
            0,
          );
          total += first?.at ?? 0;
        }
        return total / SEEDS;
      };
      const [one, three, five] = [mean('1'), mean('3'), mean('5')];
      expect(three).toBeGreaterThan(one);
      expect(five).toBeGreaterThan(three);
    },
    SLOW_TIMEOUT,
  );

  it('clamps a bot guess to the step maximum', () => {
    const answer = ROWS['5'].max;
    const puzzle = challenge('?', numberInput(1, answer), answer);
    for (let seed = 1; seed <= 50; seed += 1) {
      const plan = planBotAnswers(
        [{ id: 'bot', bot: true, botDifficulty: 'beginner' }],
        { ...puzzle, view: { ...puzzle.view, board: [[1]] } },
        'normal',
        seedOf(seed),
        0,
      );
      for (const { value } of plan) expect(value as number).toBeLessThanOrEqual(answer);
    }
  });
});
