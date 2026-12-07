import { describe, expect, it } from 'vitest';
import engine, { type SymmetryState } from '../../src/games/symmetric.ts';
import { UNAVAILABLE } from '../../src/games/shared/match.ts';
import { isRejection } from '../../src/types.ts';
import { expectGolden } from '../golden.ts';
import { asRecorded, defined, goldenRecords, recordName, roundTripping } from './replay.ts';

const records = goldenRecords('symmetric');
const COLOR = '화면에 표시된 색을 골라 주세요.';
const POSE = '현재 색의 조각은 이동하거나 회전할 수 있어요.';

const started = (index = 0): SymmetryState => {
  const record = defined(records[index]);
  return engine.create(record.options as never, record.seed, record.seats, 0).state;
};

const apply = (state: SymmetryState, seat: number, action: unknown, now = 0): SymmetryState => {
  const outcome = engine.act(state, seat, action, now);
  if (isRejection(outcome)) throw new Error(outcome.reason);
  return outcome.state;
};

/** Every piece of seat 0 posed on its dealt solution through real moves, one colour after another. */
function solved(state: SymmetryState): SymmetryState {
  let next = state;
  for (const [set, { pieces }] of state.sets.entries()) {
    next = apply(next, 0, { type: 'panel', set });
    for (const [piece, { home }] of pieces.entries()) {
      next = apply(next, 0, {
        type: 'pose',
        set,
        piece,
        x: 240 + home.x,
        y: 195 + home.y,
        angle: home.angle,
      });
    }
  }
  return next;
}

describe('symmetric golden records', () => {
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

describe('symmetric play', () => {
  it('continues from a state restored midway and refuses a wrong move with the state unchanged', () => {
    const live = apply(started(), 0, { type: 'pose', set: 0, piece: 0, x: 300, y: 200, angle: 30 });
    const restored = JSON.parse(JSON.stringify(live)) as SymmetryState;
    const now = 50000;
    expect(JSON.stringify(engine.advance(restored, now).state)).toBe(
      JSON.stringify(engine.advance(live, now).state),
    );
    expect(JSON.stringify(engine.view(restored, 0))).toBe(JSON.stringify(engine.view(live, 0)));
    const before = JSON.stringify(restored);
    const flipped = engine.act(
      restored,
      0,
      { type: 'pose', set: 0, piece: 0, x: 1, y: 1, angle: 0, flip: true },
      now,
    );
    expect(isRejection(flipped) && flipped.reason).toBe(POSE);
    const other = engine.act(
      restored,
      0,
      { type: 'pose', set: 1, piece: 0, x: 1, y: 1, angle: 0 },
      now,
    );
    expect(isRejection(other) && other.reason).toBe(POSE);
    const unknown = engine.act(restored, 0, { type: 'golden-probe' }, now);
    expect(isRejection(unknown) && unknown.reason).toBe(COLOR);
    const outsider = engine.act(restored, 7, { type: 'buzz' }, now);
    expect(isRejection(outsider) && outsider.reason).toBe(UNAVAILABLE);
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('keeps a pose on the bench', () => {
    const state = apply(started(), 0, {
      type: 'pose',
      set: 0,
      piece: 0,
      x: -999,
      y: 9999,
      angle: -90,
    });
    const placed = defined(defined(state.players[0]).work[0]?.[0]);
    expect(placed.x).toBeGreaterThanOrEqual(0);
    expect(placed.y).toBeLessThanOrEqual(390);
    expect(placed.angle).toBe(270);
  });

  it('passes nobody for a buzz on unfinished work', () => {
    const state = apply(started(), 0, { type: 'buzz' });
    expect(state.order).toEqual([]);
    expect(state.phase).toBe('work');
    expect(engine.view(state, 0)).toMatchObject({
      help: '아직 통과가 아니에요. 세 가지 모양을 다시 살펴보세요.',
    });
  });

  it('passes a seat whose three colours are joined into mirror shapes at the buzzer', () => {
    const done = apply(solved(started(0)), 0, { type: 'buzz' });
    expect(done.order).toEqual(['p0']);
    // Two seats: the race ends once a single seat is left working.
    expect(done.phase).toBe('finished');
    expect(engine.result(done)?.scores).toEqual([1, 0]);
  });

  it('judges a shape moved as a whole and turned the same way', () => {
    // Moving the whole assembly keeps the answer: shift every piece by the same offset.
    const state = solved(started(0));
    const shifted = structuredClone(state);
    for (const poses of defined(shifted.players[0]).work) {
      for (const pose of poses) pose.x += 3;
    }
    expect(apply(shifted, 0, { type: 'buzz' }).order).toEqual(['p0']);
  });

  it('lets the computer seats finish the race and ranks them by finish order', () => {
    const record = defined(records[2]);
    let state = started(2);
    let now = 0;
    for (let guard = 0; state.phase === 'work' && guard < 200; guard += 1) {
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
    const over = engine.advance(started(), 15 * 60 * 1000).state;
    expect(over.phase).toBe('finished');
    expect(over.result?.messages?.p0).toBe('마지막까지 완성하지 못했어요.');
  });

  it('gives the race to the seat that stays when the other leaves', () => {
    const left = engine.leave(started(), 1, 10).state;
    expect(left.phase).toBe('finished');
    expect(left.result?.ranking).toEqual(['p0', 'p1']);
    expect(engine.result(left)?.scores).toEqual([1, 0]);
  });
});
