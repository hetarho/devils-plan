import { describe, expect, it } from 'vitest';
import engine from '../../src/games/cube-count.ts';
import { UNAVAILABLE } from '../../src/games/shared/match.ts';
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

const records = goldenRecords('cube-count');

describe('cube-count golden records', () => {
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

  it('locks a seat for 20 seconds after a wrong guess and refuses moves out of turn', () => {
    const record = defined(records[0]);
    const middle = 0;
    const state = JSON.parse(
      JSON.stringify(stateAt(asRecorded(engine), record, middle)),
    ) as Parameters<typeof engine.act>[0];
    const now = defined(record.steps[middle]).now + 1000;
    const before = JSON.stringify(state);
    const answer = defined(state.quiz[0]).sample as number;
    const wrong = engine.act(state, 0, { request: 'answer', value: answer + 1 }, now);
    expect(isRejection(wrong)).toBe(false);
    if (isRejection(wrong)) return;
    expect(wrong.state.seats[0]?.cubeLockUntil).toBe(now + 20000);
    expect(wrong.deadline).not.toBeNull();
    const locked = engine.act(wrong.state, 0, { request: 'answer', value: answer }, now + 1000);
    expect(isRejection(locked) && locked.reason).toBe('오답 후 20초 동안은 답할 수 없어요.');
    const retry = engine.act(wrong.state, 0, { request: 'answer', value: answer }, now + 20000);
    expect(isRejection(retry)).toBe(false);
    for (const [seat, move, reason] of [
      [0, { request: 'next' }, '현재 라운드가 채점된 후 진행할 수 있습니다.'],
      [1, { request: 'next' }, '방장만 진행할 수 있습니다.'],
      [0, { request: 'answer', value: 0 }, '큐브 개수는 허용 범위 안의 정수로 입력해 주세요.'],
      [0, { request: 'answer', value: answer, round: 4 }, '이미 끝난 라운드예요.'],
      [0, { type: 'golden-probe' }, UNAVAILABLE],
      [7, { request: 'answer', value: answer }, '방에 다시 입장해 주세요.'],
    ] as const) {
      const refused = engine.act(state, seat, move, now);
      expect(isRejection(refused) && refused.reason).toBe(reason);
    }
    expect(JSON.stringify(state)).toBe(before);
  });

  it('gives the room its result by seat index', () => {
    const record = defined(records[2]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as Parameters<
      typeof engine.result
    >[0];
    const legacy = defined(record.steps.at(-1)).result as {
      score: number;
      message: string | null;
    }[];
    expect(engine.result(state)).toEqual({
      scores: legacy.map((entry) => entry.score),
      messages: legacy.map((entry) => entry.message),
    });
  });
});
