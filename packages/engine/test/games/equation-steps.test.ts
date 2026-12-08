import { describe, expect, it } from 'vitest';
import engine, { equations } from '../../src/games/equation-code.ts';
import { GAME_LEVEL_IDS, levelValues } from '../../src/levels.ts';
import { isRejection } from '../../src/types.ts';
import { defined } from './replay.ts';

const CELLS = [5, 6, 7, 8, 9];
const BOT_LEVELS = ['beginner', 'easy', 'normal', 'hard', 'expert'] as const;
const MATCHES = 100;
const SYMBOLS = new Set('0123456789+-*/^='.split(''));

describe('equation-code steps', () => {
  it('reads the cell count from the level table', () => {
    expect(GAME_LEVEL_IDS.map((level) => levelValues('equation-code', level).cells)).toEqual(CELLS);
  });

  it('holds at least 100 equations of every length', () => {
    for (const length of CELLS) {
      const pool = equations(length);
      expect(pool.length, `length ${String(length)}`).toBeGreaterThanOrEqual(100);
      expect(pool.every((value) => value.length === length)).toBe(true);
    }
  });

  it.each(GAME_LEVEL_IDS.map((level, index) => [level, defined(CELLS[index])] as const))(
    'step %s seals, signals and validates at %s cells, with the texts naming it',
    (level, cells) => {
      const state = engine.create(
        { difficulty: level, botDifficulty: 'easy' },
        3,
        [
          { name: 'a', bot: false },
          { name: 'b', bot: true, botDifficulty: 'easy' },
        ],
        0,
      ).state;
      expect(state.length).toBe(cells);
      expect(JSON.stringify(engine.view(state, 0))).toContain(`${String(cells)}칸짜리`);
      const wrong = engine.act(
        state,
        0,
        { type: 'lock', value: '1+1=2'.padEnd(cells + 1, '0') },
        0,
      );
      expect(isRejection(wrong) && wrong.reason).toBe(
        `숫자와 기호로 ${String(cells)}칸을 정확히 채워 주세요.`,
      );
      const sealed = engine.act(state, 0, { type: 'lock', value: defined(equations(cells)[0]) }, 0);
      expect(isRejection(sealed)).toBe(false);
    },
  );

  // A bot that returns an illegal row loses its turn, so every guess in the history must be a full row of symbols.
  it.each(CELLS)(
    'bots of every level make a legal guess every turn at %s cells',
    (cells) => {
      const level = defined(GAME_LEVEL_IDS[CELLS.indexOf(cells)]);
      for (let match = 0; match < MATCHES; match += 1) {
        const a = defined(BOT_LEVELS[match % 5]);
        const b = defined(BOT_LEVELS[(match + 2) % 5]);
        let step = engine.create(
          { difficulty: level, botDifficulty: 'normal' },
          1000 + match,
          [
            { name: 'a', bot: true, botDifficulty: a },
            { name: 'b', bot: true, botDifficulty: b },
          ],
          0,
        );
        for (let turns = 0; turns < 40 && step.deadline !== null; turns += 1) {
          step = engine.advance(step.state, step.deadline);
          const game = step.state;
          if (game.history.length >= 6) break;
        }
        const { history } = step.state;
        expect(history.length).toBeGreaterThan(0);
        for (const line of history) {
          expect(
            line.guess,
            `${a}/${b} match ${String(match)} round ${String(line.round)}`,
          ).toBeDefined();
          const guess = defined(line.guess);
          expect(guess).toHaveLength(cells);
          expect(Array.from(guess).every((char) => SYMBOLS.has(char))).toBe(true);
        }
      }
    },
    120_000,
  );
});
