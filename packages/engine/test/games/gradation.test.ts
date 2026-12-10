import { describe, expect, it } from 'vitest';
import engine from '../../src/games/gradation.ts';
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
  withoutView,
} from './replay.ts';

const records = goldenRecords('gradation');
// The records were made before the view carried `table`; its own test checks it.
const recorded = withoutView(asRecorded(engine), ['table']);
type State = Parameters<typeof engine.act>[0];

describe('gradation golden records', () => {
  it.each(records.map((record) => [recordName(record), record] as const))(
    'reproduces %s',
    (_name, record) => {
      expectGolden(recorded, record);
    },
  );

  it.each(records.map((record) => [recordName(record), record] as const))(
    'reproduces %s with the state round-tripped through JSON',
    (_name, record) => {
      expectGolden(roundTripping(recorded), record);
    },
  );

  it('does not reproduce a record from another seed', () => {
    const record = defined(records[0]);
    expect(() => {
      expectGolden(recorded, { ...record, seed: record.seed + 1 });
    }).toThrow();
  });

  it('continues from a state restored midway and refuses a wrong move with the state unchanged', () => {
    const record = defined(records[0]);
    // A step where a cup is being chosen.
    const middle = record.steps.findIndex(
      (_, index) =>
        index > 0 && (stateAt(asRecorded(engine), record, index) as State).phase === 'play-cup',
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
    const actor = Number(restored.actor.slice(1));
    const waiting = 1 - actor;
    const early = engine.act(restored, waiting, { type: 'cup', index: 0 }, now);
    expect(isRejection(early) && early.reason).toBe('내 차례가 되면 컵을 고를 수 있어요.');
    const used = engine.act(restored, actor, { type: 'cup', index: 9 }, now);
    expect(isRejection(used) && used.reason).toBe('아직 사용하지 않은 컵을 골라 주세요.');
    const outsider = engine.act(restored, 7, { type: 'cup', index: 0 }, now);
    expect(isRejection(outsider) && outsider.reason).toBe(UNAVAILABLE);
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('refuses a third copy of a cube and an early lock while arranging', () => {
    const record = defined(records[0]);
    const created = engine.create(record.options as never, record.seed, record.seats, 0).state;
    let state = created;
    for (const value of [9, 9]) {
      const added = engine.act(state, 0, { type: 'add', value }, 0);
      if (isRejection(added)) throw new Error(added.reason);
      state = added.state;
    }
    const third = engine.act(state, 0, { type: 'add', value: 9 }, 0);
    expect(isRejection(third) && third.reason).toBe(
      '컵은 최대 일곱 개, 같은 숫자는 두 개까지 담을 수 있어요.',
    );
    const early = engine.act(state, 0, { type: 'lock' }, 0);
    expect(isRejection(early) && early.reason).toBe('컵 일곱 개를 담은 뒤 확정해 주세요.');
    expect(state.entries.p0?.tray).toEqual([9, 9]);
  });

  it('gives the duel to the rival of a seat that leaves and ranks the leaver last', () => {
    const three = defined(records[2]);
    const created = engine.create(three.options as never, three.seed, three.seats, 0).state;
    const [first, second] = created.duel;
    const waiting = defined(created.queue[0]);
    const left = engine.leave(created, Number(defined(first).slice(1)), 10).state;
    expect(left.duel).toEqual([second, waiting]);
    expect(left.seats.find((seat) => seat.id === second)?.points).toBe(1);
    const two = defined(records[0]);
    const pair = engine.create(two.options as never, two.seed, two.seats, 0).state;
    const over = engine.leave(pair, 0, 10).state;
    expect(over.phase).toBe('finished');
    expect(over.result).toEqual({ scores: { p1: 1, p0: 0 }, ranking: ['p1', 'p0'] });
    expect(engine.result(over)?.scores).toEqual([0, 1]);
  });

  it('gives the room its result by seat index', () => {
    const record = defined(records[2]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as State;
    const legacy = defined(record.steps.at(-1)).result as { scores: Record<string, number> };
    const room = engine.result(state);
    if (!room) throw new Error('the finished match has no result');
    expect(room.scores).toEqual(state.seats.map((_, index) => legacy.scores[`p${String(index)}`]));
    expect(room.scores.reduce((sum, won) => sum + won, 0)).toBe(1);
  });
});
