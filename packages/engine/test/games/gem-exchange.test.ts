import { describe, expect, it } from 'vitest';
import engine from '../../src/games/gem-exchange.ts';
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

const records = goldenRecords('gem-exchange');
type State = Parameters<typeof engine.act>[0];

describe('gem-exchange golden records', () => {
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
    const record = defined(records[2]);
    const middle = 8;
    const live = stateAt(asRecorded(engine), record, middle) as State;
    const restored = JSON.parse(JSON.stringify(live)) as State;
    const now = defined(record.steps[middle]).now;
    const next = defined(record.steps[middle + 1]);
    expect(JSON.stringify(engine.advance(restored, next.now).state)).toBe(
      JSON.stringify(engine.advance(live, next.now).state),
    );
    const before = JSON.stringify(restored);
    const reasons = [
      [{ type: 'trade-seat', target: 'p1' }, '내 차례가 되면 카드를 교환할 수 있어요.'],
      [{ type: 'inspect', position: 0 }, '카드를 확인하려면 피스 1개가 필요해요.'],
    ] as const;
    for (const [move, reason] of reasons) {
      const refused = engine.act(restored, 0, move, now);
      expect(isRejection(refused) && refused.reason).toBe(reason);
    }
    const refused = engine.act(restored, 9, { type: 'confirm' }, now);
    expect(isRejection(refused) && refused.reason).toBe(UNAVAILABLE);
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('gives the room its result by seat index', () => {
    const record = defined(records[0]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as State;
    const legacy = defined(record.steps.at(-1)).result as {
      scores: Record<string, number>;
      pieces: Record<string, number>;
    };
    const room = engine.result(state);
    if (!room) throw new Error('the finished match has no result');
    expect(room.scores).toEqual(
      state.players.map((_, index) => legacy.scores[`p${String(index)}`]),
    );
    expect(room.pieces).toEqual(
      state.players.map((_, index) => legacy.pieces[`p${String(index)}`] ?? 0),
    );
  });
});
