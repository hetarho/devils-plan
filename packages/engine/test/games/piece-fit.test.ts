import { describe, expect, it } from 'vitest';
import engine, { type FitState } from '../../src/games/piece-fit.ts';
import { UNAVAILABLE } from '../../src/games/shared/match.ts';
import { isRejection } from '../../src/types.ts';
import { expectGolden } from '../golden.ts';
import { asRecorded, defined, goldenRecords, recordName, roundTripping } from './replay.ts';

const records = goldenRecords('piece-fit');
const REFUSED = '조각이 윤곽 안에 들어가고 다른 조각과 겹치지 않는지 확인해 주세요.';

const started = (index = 0): FitState => {
  const record = defined(records[index]);
  return engine.create(record.options as never, record.seed, record.seats, 0).state;
};

const apply = (state: FitState, seat: number, action: unknown, now = 0): FitState => {
  const outcome = engine.act(state, seat, action, now);
  if (isRejection(outcome)) throw new Error(outcome.reason);
  return outcome.state;
};

/** Every piece of seat 0 placed on its solution through real moves. */
function solved(state: FitState): FitState {
  let next = state;
  const panel = defined(next.panels[0]);
  for (const piece of panel.pieces) {
    const { anchor, rotation, flip } = piece.solution;
    for (let turn = 0; turn < rotation; turn += 1) {
      next = apply(next, 0, { type: 'rotate', set: 0, piece: piece.piece });
    }
    if (flip) next = apply(next, 0, { type: 'flip', set: 0, piece: piece.piece });
    next = apply(next, 0, { type: 'place', set: 0, piece: piece.piece, anchor });
  }
  return next;
}

describe('piece-fit golden records', () => {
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

describe('piece-fit play', () => {
  it('continues from a state restored midway and refuses a wrong move with the state unchanged', () => {
    const live = apply(started(), 0, { type: 'rotate', set: 0, piece: 0 }, 10);
    const restored = JSON.parse(JSON.stringify(live)) as FitState;
    const now = 50000;
    expect(JSON.stringify(engine.advance(restored, now).state)).toBe(
      JSON.stringify(engine.advance(live, now).state),
    );
    expect(JSON.stringify(engine.view(restored, 0))).toBe(JSON.stringify(engine.view(live, 0)));
    const before = JSON.stringify(restored);
    const outside = engine.act(restored, 0, { type: 'place', set: 0, piece: 0, anchor: 0 }, now);
    expect(isRejection(outside) && outside.reason).toBe(REFUSED);
    const unknown = engine.act(restored, 0, { type: 'golden-probe' }, now);
    expect(isRejection(unknown) && unknown.reason).toBe(REFUSED);
    const outsider = engine.act(restored, 7, { type: 'buzz' }, now);
    expect(isRejection(outsider) && outsider.reason).toBe(UNAVAILABLE);
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('passes nobody for a buzz on unfinished work', () => {
    const state = apply(started(), 0, { type: 'buzz' });
    expect(state.order).toEqual([]);
    expect(state.phase).toBe('work');
    expect(engine.view(state, 0)).toMatchObject({
      help: '아직 완성이 아니에요. 조각 여섯 개를 모두 조립 틀 안에 놓은 뒤 버저를 눌러요.',
    });
  });

  it('passes a seat that places every piece on its solution and presses the buzzer', () => {
    const done = apply(solved(started(0)), 0, { type: 'buzz' });
    expect(done.order).toEqual(['p0']);
    // Two seats: the race ends once a single seat is left working.
    expect(done.phase).toBe('finished');
    expect(engine.result(done)?.scores).toEqual([1, 0]);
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

  it('closes the race at fifteen minutes at step 3 and ranks the seats by progress', () => {
    const state = apply(started(), 0, { type: 'place', set: 0, piece: 0, anchor: 2 });
    const over = engine.advance(state, 15 * 60 * 1000).state;
    expect(over.phase).toBe('finished');
    expect(over.result?.messages?.p0).toBe('마지막까지 완성하지 못했어요.');
  });

  it('gives the race to the seat that stays when the other leaves', () => {
    const left = engine.leave(started(), 1, 10).state;
    expect(left.phase).toBe('finished');
    expect(left.result?.ranking).toEqual(['p0', 'p1']);
    expect(left.result?.scores).toEqual({ p0: 1, p1: 0 });
    expect(engine.result(left)?.scores).toEqual([1, 0]);
  });
});
