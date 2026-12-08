import { describe, expect, it } from 'vitest';
import { matchSettings } from './settings.ts';

describe('matchSettings (GAMES-21)', () => {
  it('plays step 3 without a difficulty and stores the step for an older name', () => {
    expect(matchSettings({}).difficulty).toBe('3');
    expect(matchSettings({ difficulty: 'easy' }).difficulty).toBe('1');
    expect(matchSettings({ difficulty: 'normal' }).difficulty).toBe('3');
    expect(matchSettings({ difficulty: 'hard' }).difficulty).toBe('5');
    expect(matchSettings({ difficulty: '4' }).difficulty).toBe('4');
  });

  it('accepts random and refuses anything else', () => {
    expect(matchSettings({ difficulty: 'random' }).difficulty).toBe('random');
    for (const difficulty of ['0', '6', 'expert', '', 3, null]) {
      expect(() => matchSettings({ difficulty })).toThrow('난이도를 선택해 주세요.');
    }
  });
});
