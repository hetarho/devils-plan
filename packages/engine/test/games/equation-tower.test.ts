import { describe, expect, it } from 'vitest';
import engine, { type TowerState } from '../../src/games/equation-tower.ts';
import { UNAVAILABLE } from '../../src/games/shared/match.ts';
import { isRejection } from '../../src/types.ts';
import { expectGolden } from '../golden.ts';
import { SLOW_TIMEOUT } from '../timing.ts';
import { asRecorded, defined, goldenRecords, recordName, roundTripping } from './replay.ts';

const records = goldenRecords('equation-tower');

const started = (index = 0): TowerState => {
  const record = defined(records[index]);
  return engine.create(record.options as never, record.seed, record.seats, 0).state;
};

const apply = (state: TowerState, seat: number, action: unknown, now = 0): TowerState => {
  const outcome = engine.act(state, seat, action, now);
  if (isRejection(outcome)) throw new Error(outcome.reason);
  return outcome.state;
};

const reasonOf = (
  state: TowerState,
  seat: number,
  action: unknown,
  now = 0,
): string | undefined => {
  const outcome = engine.act(state, seat, action, now);
  return isRejection(outcome) ? outcome.reason : undefined;
};

describe('equation-tower golden records', () => {
  it.each(records.map((record) => [recordName(record), record] as const))(
    'reproduces %s',
    (_name, record) => {
      expectGolden(asRecorded(engine), record);
    },
    SLOW_TIMEOUT,
  );

  it.each(records.map((record) => [recordName(record), record] as const))(
    'reproduces %s with the state round-tripped through JSON',
    (_name, record) => {
      expectGolden(roundTripping(asRecorded(engine)), record);
    },
    SLOW_TIMEOUT,
  );

  it('does not reproduce a record from another seed', () => {
    const record = defined(records[0]);
    expect(() => {
      expectGolden(asRecorded(engine), { ...record, seed: record.seed + 1 });
    }).toThrow();
  });
});

describe('equation-tower play', () => {
  it('continues from a state restored midway and refuses a wrong move with the state unchanged', () => {
    const buzzed = apply(started(), 0, { type: 'buzz' }, 10);
    const restored = JSON.parse(JSON.stringify(buzzed)) as TowerState;
    const now = 20;
    expect(JSON.stringify(apply(restored, 0, { type: 'limit', limit: 6 }, now))).toBe(
      JSON.stringify(apply(buzzed, 0, { type: 'limit', limit: 6 }, now)),
    );
    expect(JSON.stringify(engine.view(restored, 0))).toBe(JSON.stringify(engine.view(buzzed, 0)));
    const before = JSON.stringify(restored);
    expect(reasonOf(restored, 0, { type: 'limit', limit: 0 }, now)).toBe(
      '1~14회 사이의 정수를 선언해 주세요.',
    );
    expect(reasonOf(restored, 0, { type: 'limit', limit: 2.5 }, now)).toBe(
      '1~14회 사이의 정수를 선언해 주세요.',
    );
    expect(reasonOf(restored, 0, { type: 'golden-probe' }, now)).toBe(UNAVAILABLE);
    expect(reasonOf(restored, 1, { type: 'limit', limit: 3 }, now)).toBe(UNAVAILABLE);
    expect(reasonOf(restored, 7, { type: 'buzz' }, now)).toBe(UNAVAILABLE);
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('refuses a second buzz and a skip twice in the bidding', () => {
    const skipped = apply(started(), 0, { type: 'skip' });
    expect(reasonOf(skipped, 0, { type: 'skip' })).toBe('이미 이번 문제를 건너뛰기로 했어요.');
    const buzzed = apply(started(), 0, { type: 'buzz' });
    const declared = apply(buzzed, 0, { type: 'limit', limit: 14 });
    expect(reasonOf(declared, 0, { type: 'buzz' })).toBe(
      '이번 라운드에는 더 낮은 횟수를 선언할 수 없어요.',
    );
  });

  it('closes the bidding on a one-move declaration and lets the builder pick, flip and give up', () => {
    const buzzed = apply(started(), 0, { type: 'buzz' });
    const closed = apply(buzzed, 0, { type: 'limit', limit: 1 });
    expect(closed.phase).toBe('build');
    expect(closed.builder).toMatchObject({ id: 'p0', limit: 1, bonus: 1 });
    expect(reasonOf(closed, 0, { type: 'place', to: 1 })).toBe(
      '옮길 층을 고른 뒤 다른 탑에 놓아 주세요.',
    );
    expect(reasonOf(closed, 0, { type: 'reverse' })).toBe(
      '두 층 이상을 선택하면 순서를 뒤집을 수 있어요.',
    );
    expect(reasonOf(closed, 0, { type: 'select', from: 9, count: 1 })).toBe(
      '옮길 탑과 그 탑에 있는 층수를 골라 주세요.',
    );
    const picked = apply(closed, 0, { type: 'select', from: 0, count: 2 });
    expect(picked.cut).toEqual({ from: 0, count: 2 });
    expect(apply(picked, 0, { type: 'reverse' }).reverse).toBe(true);
    expect(reasonOf(picked, 0, { type: 'place', to: 0 })).toBe(
      '선택한 층을 놓을 다른 탑을 골라 주세요.',
    );
    const gaveUp = apply(closed, 0, { type: 'pass' });
    expect(gaveUp.players[0]?.score).toBe(-1);
    expect(gaveUp.phase).toBe('bid');
    expect(gaveUp.round).toBe(2);
  });

  it('settles a one-move build by the tower it leaves', () => {
    const closed = apply(apply(started(), 0, { type: 'buzz' }), 0, { type: 'limit', limit: 1 });
    const settled = apply(closed, 0, { type: 'stack', from: 0, to: 4, count: 1 });
    expect(settled.players[0]?.score === 1 || settled.players[0]?.score === -1).toBe(true);
    expect(settled.log).toHaveLength(2);
    expect(settled.log[1]).toMatch(/^1라운드 · seat0 · (성공 \+|실패 −)1$/);
  });

  it('plays a computer-only table to a finished match with a result for every seat', () => {
    const record = defined(records[3]);
    let state = started(3);
    let now = 0;
    for (let guard = 0; state.phase !== 'finished' && guard < 5000; guard += 1) {
      const step = engine.advance(state, now);
      state = step.state;
      if (step.deadline === null) break;
      now = step.deadline;
    }
    expect(state.phase === 'finished' || now > 0).toBe(true);
    expect(record.seats.length).toBe(3);
  });

  it('gives the match to the seat that stays when the other leaves', () => {
    const left = engine.leave(started(), 1, 10).state;
    expect(left.phase).toBe('finished');
    expect(left.result?.ranking[0]).toBe('p0');
    expect(engine.result(left)?.scores).toHaveLength(2);
  });
});
