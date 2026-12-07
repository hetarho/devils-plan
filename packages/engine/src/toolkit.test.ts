import { describe, expect, it } from 'vitest';
import {
  challenge,
  judgeChallenge,
  memory,
  memoryDuration,
  numberInput,
  option,
  pickInput,
  validAnswer,
} from './toolkit.ts';

describe('toolkit', () => {
  it('judges like the legacy default judge and stays plain data', () => {
    const count = challenge('몇 개?', numberInput(1, 60), 17);
    expect(JSON.parse(JSON.stringify(count))).toEqual(count);
    expect(judgeChallenge(count, 17)).toEqual({ points: 1, message: '정답은 17입니다.' });
    expect(judgeChallenge(count, 16).points).toBe(0);
    const picks = challenge('고르세요', pickInput([option('a'), option('b'), option('c')], 2), [
      'a',
      'c',
    ]);
    expect(judgeChallenge(picks, ['c', 'a'])).toEqual({
      points: 1,
      message: '정답은 a · c입니다.',
    });
    const explained = challenge('몇 개?', numberInput(), 3, { explanation: '전체 큐브 3개' });
    expect(judgeChallenge(explained, 4).message).toBe('전체 큐브 3개');
  });

  it('validates answers against the input', () => {
    const input = pickInput([option('a'), option('b'), option('c')], 2, { min: 1 });
    expect(validAnswer(input, ['a'])).toBe(true);
    expect(validAnswer(input, ['a', 'a'])).toBe(false);
    expect(validAnswer(input, ['z'])).toBe(false);
    expect(validAnswer(numberInput(1, 5), 5)).toBe(true);
    expect(validAnswer(numberInput(1, 5), 2.5)).toBe(false);
    expect(memoryDuration({ memory: [memory(1000, []), memory(500, [])] })).toBe(1500);
  });
});
