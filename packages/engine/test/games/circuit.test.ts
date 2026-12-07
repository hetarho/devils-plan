import { describe, expect, it } from 'vitest';
import engine from '../../src/games/circuit.ts';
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

const records = goldenRecords('circuit');
type State = Parameters<typeof engine.act>[0];

describe('circuit golden records', () => {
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
    const middle = 4;
    const live = stateAt(asRecorded(engine), record, middle) as State;
    const restored = JSON.parse(JSON.stringify(live)) as State;
    const now = defined(record.steps[middle]).now;
    const next = defined(record.steps[middle + 1]);
    expect(JSON.stringify(engine.advance(restored, next.now).state)).toBe(
      JSON.stringify(engine.advance(live, next.now).state),
    );
    const before = JSON.stringify(restored);
    const active = Number(restored.seats[restored.current]?.id.slice(1));
    const refused = engine.act(restored, active, { tool: 'swap', tile: 0, amount: 9 }, now);
    expect(isRejection(refused) && refused.reason).toBe(
      '교환에 쓸 크레딧을 1~3개 사이에서 골라 주세요.',
    );
    const other = (active + 1) % restored.seats.length;
    const notYours = engine.act(restored, other, { tool: 'public', tile: 0 }, now);
    expect(isRejection(notYours) && notYours.reason).toBe('내 차례에만 도구를 쓸 수 있어요.');
    const outsider = engine.act(restored, 9, { tool: 'public', tile: 0 }, now);
    expect(isRejection(outsider) && outsider.reason).toBe('내 차례에만 도구를 쓸 수 있어요.');
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('gives the room its result by seat index', () => {
    const record = defined(records[0]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as State;
    const legacy = defined(record.steps.at(-1)).result as { id: string; survived: boolean }[];
    const room = engine.result(state);
    if (!room) throw new Error('the finished match has no result');
    expect(room.scores).toEqual(legacy.map((seat) => Number(seat.survived)));
    expect(room.pieces).toEqual(legacy.map((seat) => Number(seat.survived)));
  });

  it('refuses a move once the tiles are opened', () => {
    const record = defined(records[0]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as State;
    const refused = engine.act(state, 0, { tool: 'public', tile: 0 }, 0);
    expect(isRejection(refused) && refused.reason).toBe(UNAVAILABLE);
  });
});
