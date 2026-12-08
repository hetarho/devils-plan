import { describe, expect, it } from 'vitest';
import fixture from '../test/fixtures/bots.json' with { type: 'json' };
import {
  atLeast,
  atMost,
  botDueAt,
  botLevel,
  levelRank,
  levelTable,
  planBotAnswers,
  scheduleBots,
} from './bots.ts';
import type { Challenge } from './toolkit.ts';

// bots.json records seeded quiz answers, including the Flag Memory calibration from T223.
describe('bot levels', () => {
  it('resolves a seat level, then the fallback, then normal', () => {
    expect(botLevel({ botDifficulty: 'expert' }, 'easy')).toBe('expert');
    expect(botLevel({ botDifficulty: 'bogus' }, 'easy')).toBe('easy');
    expect(botLevel(undefined, 'random')).toBe('normal');
    expect(levelRank('beginner')).toBe(0);
    expect(atLeast('hard', 'normal') && atMost('easy', 'normal')).toBe(true);
  });

  it('requires all five levels in a table', () => {
    expect(() => levelTable({ easy: 1, normal: 2, hard: 3 })).toThrow('bot level table needs');
  });

  it('scales a seat level against the room level', () => {
    const game = { botDifficulty: 'normal', dueAt: 100000 };
    scheduleBots(game, 1000, 10000);
    expect(botDueAt(game, { botDifficulty: 'normal' })).toBe(11000);
    expect(botDueAt(game, { botDifficulty: 'expert' })).toBe(5500);
    expect(botDueAt(game, { botDifficulty: 'beginner' })).toBe(20000);
  });

  it.each(fixture.cases.map((item, index) => [index, item] as const))(
    'plans the seeded quiz answers, case %i',
    (_, item) => {
      const puzzle = fixture.puzzles[item.puzzle as 'cube' | 'flag'] as Challenge;
      const answers = planBotAnswers(
        fixture.players,
        puzzle,
        item.difficulty,
        item.seed,
        item.readyAt,
        item.cubeLock,
      );
      expect(answers).toEqual(item.answers);
    },
  );
});
