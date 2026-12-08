import { describe, expect, it } from 'vitest';
import engine from '../../src/games/equation-code.ts';
import { isRejection } from '../../src/types.ts';
import { expectGolden } from '../golden.ts';
import {
  asRecorded,
  defined,
  goldenRecords,
  recordName,
  roundTripping,
  stateAt,
} from './replay.ts';

const records = goldenRecords('equation-code');
type State = Parameters<typeof engine.act>[0];

describe('equation-code golden records', () => {
  it.each(records.map((record) => [recordName(record), record] as const))(
    'reproduces %s',
    (_name, record) => {
      expectGolden(asRecorded(engine), record);
    },
  );

  it.each(records.map((record) => [recordName(record), record] as const))(
    'reproduces %s with the state round-tripped through JSON',
    (_name, record) => {
      expectGolden(roundTripping(asRecorded(engine)), record);
    },
  );

  it('does not reproduce a record from another seed', () => {
    const record = defined(records[0]);
    expect(() => {
      expectGolden(asRecorded(engine), { ...record, seed: record.seed + 1 });
    }).toThrow();
  });

  it('continues from a state restored midway and refuses a wrong guess with the state unchanged', () => {
    const record = defined(records[0]);
    // A step where the seats read the signals and guess.
    const middle = record.steps.findIndex(
      (_, index) =>
        index > 0 && (stateAt(asRecorded(engine), record, index) as State).phase === 'signals',
    );
    expect(middle).toBeGreaterThan(0);
    const live = stateAt(asRecorded(engine), record, middle) as State;
    const restored = JSON.parse(JSON.stringify(live)) as State;
    const now = defined(record.steps[middle]).now;
    const next = defined(record.steps[middle + 1]);
    expect(JSON.stringify(engine.advance(restored, next.now).state)).toBe(
      JSON.stringify(engine.advance(live, next.now).state),
    );
    const before = JSON.stringify(restored);
    // Step 3 plays seven cells.
    const short = engine.act(restored, 0, { type: 'lock', value: '1+1=2' }, now);
    expect(isRejection(short) && short.reason).toBe('숫자와 기호로 7칸을 정확히 채워 주세요.');
    const outsider = engine.act(restored, 7, { type: 'tile', token: '1' }, now);
    expect(isRejection(outsider) && outsider.reason).toBe(
      '이미 제출했거나 수식을 입력할 수 있는 단계가 끝났어요.',
    );
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('seals only a true equation of the step length (seven cells at step 3), with the legacy reason for each fault', () => {
    const record = defined(records[0]);
    const state = engine.create(record.options as never, record.seed, record.seats, 0).state;
    const refuse = (value: string) => {
      const outcome = engine.act(state, 0, { type: 'lock', value }, 0);
      return isRejection(outcome) ? outcome.reason : 'accepted';
    };
    expect(refuse('12+3=15')).toBe('accepted');
    expect(refuse('12+34=47')).toBe('숫자와 기호로 7칸을 정확히 채워 주세요.');
    expect(refuse('12+3+45')).toBe('등호가 하나 이상 있어야 해요.');
    expect(refuse('12+3=-5')).toBe(
      '기호는 맨 앞이나 맨 뒤에 올 수 없고, 기호끼리 이웃할 수 없어요.',
    );
    expect(refuse('12+3=05')).toBe('0으로 시작하는 두 자리 이상의 수가 들어 있어요.');
    expect(refuse('1/0+3=5')).toBe(
      '계산할 수 없는 식이에요. 0으로 나누기, 0의 0제곱, 너무 큰 거듭제곱은 쓸 수 없어요.',
    );
    expect(refuse('12+3=45')).toBe(
      '등식이 성립하지 않아요. 등호로 나눈 식을 계산했을 때 모두 같은 값이어야 해요.',
    );
    expect(refuse('12 × 3=36')).toBe('accepted');
    expect(refuse('2^3=008')).toBe('0으로 시작하는 두 자리 이상의 수가 들어 있어요.');
    expect(refuse('2^3×1=8')).toBe('accepted');
    expect(refuse('2^3×4=32')).toBe('숫자와 기호로 7칸을 정확히 채워 주세요.');
  });

  it('ends the match for the seats that stay when one leaves', () => {
    const record = defined(records[0]);
    const created = engine.create(record.options as never, record.seed, record.seats, 0).state;
    const over = engine.leave(created, 1, 10);
    expect(over.deadline).toBeNull();
    expect(over.state.result).toEqual({ scores: { p0: 1, p1: 0 }, ranking: ['p0', 'p1'] });
    expect(engine.view(over.state, 0).title).toBe('수식 신호등 결과');
  });

  it('gives the room its result by seat index', () => {
    const record = defined(records[0]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as State;
    const legacy = defined(record.steps.at(-1)).result as { scores: Record<string, number> };
    const room = engine.result(state);
    if (!room) throw new Error('the finished match has no result');
    expect(room.scores).toEqual(state.seats.map((_, index) => legacy.scores[`p${String(index)}`]));
  });
});
