import { describe, expect, it } from 'vitest';
import engine, { type FenceState } from '../../src/games/loop-fence.ts';
import { UNAVAILABLE } from '../../src/games/shared/match.ts';
import { isRejection } from '../../src/types.ts';
import { expectGolden } from '../golden.ts';
import { asRecorded, defined, goldenRecords, recordName, roundTripping } from './replay.ts';

const records = goldenRecords('loop-fence');

const started = (index = 0): FenceState => {
  const record = defined(records[index]);
  return engine.create(record.options as never, record.seed, record.seats, 0).state;
};

const apply = (state: FenceState, seat: number, action: unknown, now = 0): FenceState => {
  const outcome = engine.act(state, seat, action, now);
  if (isRejection(outcome)) throw new Error(outcome.reason);
  return outcome.state;
};

/** Seat 0 draws the whole answer loop through real moves. */
function drawn(state: FenceState): FenceState {
  let next = state;
  for (const code of state.outer) {
    const [from, to] = code.split('.').map(Number);
    next = apply(next, 0, { type: 'edge', from, to });
  }
  return next;
}

describe('loop-fence golden records', () => {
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
});

describe('loop-fence play', () => {
  it('continues from a state restored midway and refuses a wrong move with the state unchanged', () => {
    const live = apply(started(), 0, { type: 'edge', from: 0, to: 1 }, 10);
    const restored = JSON.parse(JSON.stringify(live)) as FenceState;
    const now = 50000;
    expect(JSON.stringify(engine.advance(restored, now).state)).toBe(
      JSON.stringify(engine.advance(live, now).state),
    );
    expect(JSON.stringify(engine.view(restored, 0))).toBe(JSON.stringify(engine.view(live, 0)));
    const before = JSON.stringify(restored);
    const outside = engine.act(restored, 0, { type: 'edge', from: 0, to: 9999 }, now);
    expect(isRejection(outside) && outside.reason).toBe('판 안에서 두 점을 골라 주세요.');
    const apart = engine.act(restored, 0, { type: 'edge', from: 0, to: 2 }, now);
    expect(isRejection(apart) && apart.reason).toBe(
      '가로나 세로로 바로 이웃한 두 점을 이어 주세요.',
    );
    const unknown = engine.act(restored, 0, { type: 'golden-probe' }, now);
    expect(isRejection(unknown) && unknown.reason).toBe(
      '울타리나 × 표시를 놓거나 정답을 확인해 주세요.',
    );
    const outsider = engine.act(restored, 7, { type: 'buzz' }, now);
    expect(isRejection(outsider) && outsider.reason).toBe(UNAVAILABLE);
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('toggles a line and a × mark on the same edge', () => {
    let state = apply(started(), 0, { type: 'edge', from: 0, to: 1 });
    expect(state.players[0]?.edges).toEqual(['0.1']);
    state = apply(state, 0, { type: 'tool', tool: 'cross' });
    state = apply(state, 0, { type: 'edge', from: 1, to: 0 });
    expect(state.players[0]).toMatchObject({ edges: [], marks: ['0.1'] });
    state = apply(state, 0, { type: 'edge', from: 0, to: 1 });
    expect(state.players[0]?.marks).toEqual([]);
  });

  it('passes nobody for a buzz on a wrong answer', () => {
    const state = apply(started(), 0, { type: 'buzz' });
    expect(state.order).toEqual([]);
    expect(state.phase).toBe('work');
    expect(engine.view(state, 0)).toMatchObject({
      phase: 'draw',
      help: '아직 정답이 아니에요. 숫자마다 둘러싼 선의 수가 맞는지, 끊기거나 갈라지지 않은 고리 하나인지 확인해요.',
    });
  });

  it('passes a seat that draws the answer loop and presses the buzzer', () => {
    const done = apply(drawn(started()), 0, { type: 'buzz' });
    expect(done.order).toEqual(['p0']);
    // Two seats: the race ends once a single seat is left working.
    expect(done.phase).toBe('finished');
    expect(engine.result(done)?.scores).toEqual([1, 0]);
  });

  it('lets the computer seats finish the race and ranks them by finish order', () => {
    const record = defined(records[2]);
    let state = started(2);
    let now = 0;
    for (let guard = 0; state.phase === 'work' && guard < 2000; guard += 1) {
      const step = engine.advance(state, now);
      state = step.state;
      if (step.deadline === null) break;
      now = step.deadline;
    }
    expect(state.phase).toBe('finished');
    expect(state.order.length).toBe(record.seats.length - 1);
    expect(state.result?.ranking).toHaveLength(record.seats.length);
  });

  it('closes the race at fifteen minutes and ranks the seats by progress', () => {
    const state = apply(started(), 0, { type: 'edge', from: 0, to: 1 });
    const over = engine.advance(state, 15 * 60 * 1000).state;
    expect(over.phase).toBe('finished');
    expect(over.result?.messages?.p0).toBe('마지막까지 완성하지 못했어요.');
  });

  it.each([
    ['1', 15],
    ['2', 15],
    ['3', 15],
    ['4', 30],
    ['5', 60],
    ['normal', 15],
    ['hard', 60],
  ])('closes the race at the limit of step %s: %i minutes', (difficulty, minutes) => {
    const record = defined(records[0]);
    const options = { ...(record.options as object), difficulty };
    const people = record.seats.map((seat) => ({ ...seat, bot: false }));
    const begun = engine.create(options, record.seed, people, 0).state;
    const minute = 60 * 1000;
    expect(begun.dueAt).toBe(minutes * minute);
    const early = engine.advance(begun, minutes * minute - 1).state;
    expect(early.phase).toBe('work');
    expect(engine.advance(early, minutes * minute).state.phase).toBe('finished');
  });

  it('gives the race to the seat that stays when the other leaves', () => {
    const left = engine.leave(started(), 1, 10).state;
    expect(left.phase).toBe('finished');
    expect(left.result?.ranking).toEqual(['p0', 'p1']);
    expect(left.result?.scores).toEqual({ p0: 1, p1: 0 });
    expect(engine.result(left)?.scores).toEqual([1, 0]);
  });
});
