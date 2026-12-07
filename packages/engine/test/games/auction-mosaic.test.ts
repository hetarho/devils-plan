import { describe, expect, it } from 'vitest';
import engine from '../../src/games/auction-mosaic.ts';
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

const records = goldenRecords('auction-mosaic');
type State = Parameters<typeof engine.act>[0];

describe('auction-mosaic golden records', () => {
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
    const middle = 9;
    const live = stateAt(asRecorded(engine), record, middle) as State;
    const restored = JSON.parse(JSON.stringify(live)) as State;
    const now = defined(record.steps[middle]).now;
    const next = defined(record.steps[middle + 1]);
    expect(JSON.stringify(engine.advance(restored, next.now).state)).toBe(
      JSON.stringify(engine.advance(live, next.now).state),
    );
    const before = JSON.stringify(restored);
    const reasons = [
      [{ type: 'load', coin: 99 }, '아직 쓰지 않은 내 토큰을 골라 주세요.'],
      [{ type: 'bid' }, '입찰함에 토큰을 하나 이상 담아 주세요.'],
      [{ type: 'pass' }, '토큰을 모두 쓴 뒤에 입찰을 포기할 수 있어요.'],
      [{ type: 'redeem' }, '1점 토큰으로 바꿀 피스가 없거나 교환 한도에 도달했어요.'],
    ] as const;
    for (const [move, reason] of reasons) {
      const refused = engine.act(restored, 0, move, now);
      expect(isRejection(refused) && refused.reason).toBe(reason);
    }
    const refused = engine.act(restored, 9, { type: 'bid' }, now);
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
