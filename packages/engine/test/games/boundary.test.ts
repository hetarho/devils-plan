import { describe, expect, it } from 'vitest';
import engine from '../../src/games/boundary.ts';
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

const records = goldenRecords('boundary');
type State = Parameters<typeof engine.act>[0];

describe('boundary golden records', () => {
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
    const middle = 40;
    const live = stateAt(asRecorded(engine), record, middle) as State;
    const restored = JSON.parse(JSON.stringify(live)) as State;
    const now = defined(record.steps[middle]).now;
    const next = defined(record.steps[middle + 1]);
    expect(JSON.stringify(engine.advance(restored, next.now).state)).toBe(
      JSON.stringify(engine.advance(live, next.now).state),
    );
    const before = JSON.stringify(restored);
    expect(restored.phase).toBe('move');
    const mover = Number(defined(restored.seats[restored.index]).id.slice(1));
    for (const [seat, move, reason] of [
      [9, { action: 'move', from: 0, to: 1 }, '내 차례가 되면 말을 움직일 수 있어요.'],
      [mover, { action: 'move', from: 0, to: 0 }, '고른 말로 이동할 수 있는 칸을 선택해 주세요.'],
      [mover, { action: 'wall', edge: '0:1' }, UNAVAILABLE],
      [mover, { type: 'golden-probe' }, UNAVAILABLE],
    ] as const) {
      const refused = engine.act(restored, seat, move, now);
      expect(isRejection(refused) && refused.reason).toBe(reason);
    }
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('gives the room its result by seat index', () => {
    const record = defined(records[2]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as State;
    const legacy = defined(record.steps.at(-1)).result as {
      winners: string[];
      scores: { id: string; points: number }[];
      pieces: Record<string, number>;
    };
    const room = engine.result(state);
    if (!room) throw new Error('the finished match has no result');
    expect(room.scores).toHaveLength(3);
    for (const [index, score] of room.scores.entries()) {
      const id = `p${String(index)}`;
      const points = legacy.scores.find((entry) => entry.id === id)?.points ?? 0;
      expect(score).toBe(legacy.winners.includes(id) ? 1 : points / 100);
      expect(room.messages[index]).toBe(`영역 ${String(points)}칸`);
      expect(room.pieces[index]).toBe(legacy.pieces[id] ?? 0);
    }
  });
});
