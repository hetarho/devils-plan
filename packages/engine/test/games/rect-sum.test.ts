import { describe, expect, it } from 'vitest';
import engine from '../../src/games/rect-sum.ts';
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

const records = goldenRecords('rect-sum');

interface Seen {
  phase: string;
  entry?: unknown;
}

describe('rect-sum golden records', () => {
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

  it.each([
    ['a call from a seat that did not buzz', (view: Seen) => view.phase === 'race', UNAVAILABLE],
    [
      'a call out of range from the buzzer',
      (view: Seen) => view.entry !== undefined,
      '직사각형 수는 0~2500 사이의 정수로 입력해 주세요.',
    ],
  ] as const)(
    'refuses %s midway with the legacy reason, the state unchanged',
    (_name, when, reason) => {
      const record = records.reduce((longest, entry) =>
        entry.steps.length > longest.steps.length ? entry : longest,
      );
      const middle = record.steps.findIndex(
        (step, index) => index >= record.steps.length / 2 && when(step.views['0'] as Seen),
      );
      expect(middle).toBeGreaterThan(0);
      const state = JSON.parse(
        JSON.stringify(stateAt(asRecorded(engine), record, middle)),
      ) as Parameters<typeof engine.act>[0];
      const before = JSON.stringify(state);
      const refused = engine.act(
        state,
        0,
        { type: 'say', value: 2501 },
        defined(record.steps[middle]).now,
      );
      expect(isRejection(refused) && refused.reason).toBe(reason);
      expect(JSON.stringify(state)).toBe(before);
    },
  );

  it('gives the room its result by seat index', () => {
    const record = defined(records[0]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as Parameters<
      typeof engine.result
    >[0];
    const legacy = defined(record.steps.at(-1)).result as { scores: Record<string, number> };
    expect(engine.result(state)?.scores).toEqual([legacy.scores.p0, legacy.scores.p1]);
  });
});
