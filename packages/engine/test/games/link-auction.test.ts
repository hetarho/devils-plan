import { describe, expect, it } from 'vitest';
import engine from '../../src/games/link-auction.ts';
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

const records = goldenRecords('link-auction');
type State = Parameters<typeof engine.act>[0];

describe('link-auction golden records', () => {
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
    const middle = 6;
    const live = stateAt(asRecorded(engine), record, middle) as State;
    const restored = JSON.parse(JSON.stringify(live)) as State;
    const now = defined(record.steps[middle]).now;
    const next = defined(record.steps[middle + 1]);
    expect(JSON.stringify(engine.advance(restored, next.now).state)).toBe(
      JSON.stringify(engine.advance(live, next.now).state),
    );
    const before = JSON.stringify(restored);
    const selector = restored.selector;
    const other = 1 - selector;
    const [phase, reasons] =
      restored.phase === 'target'
        ? ([
            'target',
            [
              [
                other,
                { action: 'target', start: 0, end: 2 },
                '지점을 고를 차례인 참가자를 기다려 주세요.',
              ],
              [
                selector,
                { action: 'target', start: 0, end: 3 },
                '한 줄에 이어진 빈 지점 세 곳을 골라 주세요.',
              ],
              [
                selector,
                { action: 'bid', coins: [1, 1, 1] },
                '지점 세 곳이 정해지면 칩을 걸 수 있어요.',
              ],
            ],
          ] as const)
        : ([
            'bid',
            [
              [
                0,
                { action: 'bid', coins: [0, 1, 1] },
                '지점 세 곳에 각각 칩 1개 이상을 걸어 주세요.',
              ],
              [0, { action: 'bid', coins: [9, 9, 9] }, '걸려는 칩이 보유한 칩보다 많아요.'],
              [0, { action: 'target', start: 0, end: 2 }, '이미 세 지점의 칩을 제출했어요.'],
            ],
          ] as const);
    expect(restored.phase).toBe(phase);
    for (const [seat, move, reason] of reasons) {
      const refused = engine.act(restored, seat, move, now);
      expect(isRejection(refused) && refused.reason).toBe(reason);
    }
    const refused = engine.act(restored, 9, { action: 'bid', coins: [1, 1, 1] }, now);
    expect(isRejection(refused) && refused.reason).toBe(UNAVAILABLE);
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('gives the room its result by seat index', () => {
    const record = defined(records[0]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as State;
    const legacy = defined(record.steps.at(-1)).result as {
      winners: string[];
      pieces: Record<string, number>;
    };
    const room = engine.result(state);
    if (!room) throw new Error('the finished match has no result');
    expect(room.scores).toEqual(
      state.seats.map((_, index) => (legacy.winners.includes(`p${String(index)}`) ? 1 : 0)),
    );
    expect(room.messages).toEqual(
      state.seats.map((_, index) =>
        legacy.winners.includes(`p${String(index)}`) ? '승리' : '패배',
      ),
    );
    expect(room.pieces).toEqual(
      state.seats.map((_, index) => legacy.pieces[`p${String(index)}`] ?? 0),
    );
  });
});
