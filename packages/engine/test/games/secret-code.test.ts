import { describe, expect, it } from 'vitest';
import engine from '../../src/games/secret-code.ts';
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

const records = goldenRecords('secret-code');
type State = Parameters<typeof engine.act>[0];

describe('secret-code golden records', () => {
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

  it('continues from a state restored midway and refuses a wrong move with the state unchanged', () => {
    const record = defined(records[0]);
    // The first step after the opening deal, while the problem is open for deduction.
    const middle = record.steps.findIndex(
      (_, index) =>
        index > 0 && (stateAt(asRecorded(engine), record, index) as State).phase === 'deduce',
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
    const refused = engine.act(restored, 0, { type: 'pick', card: 'Z9' }, now);
    expect(isRejection(refused) && refused.reason).toBe('현재 판에 있는 글자 카드를 골라 주세요.');
    const outsider = engine.act(restored, 9, { type: 'buzz' }, now);
    expect(isRejection(outsider) && outsider.reason).toBe(UNAVAILABLE);
    expect(JSON.stringify(restored)).toBe(before);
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
