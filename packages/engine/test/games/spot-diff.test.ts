import { describe, expect, it } from 'vitest';
import engine from '../../src/games/spot-diff.ts';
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

const records = goldenRecords('spot-diff');

interface Seen {
  phase: string;
  groups: { controls: { action?: { type: string } }[] }[];
}

const marking = (view: Seen) =>
  view.groups.some((group) => group.controls.some((control) => control.action?.type === 'lock'));

describe('spot-diff golden records', () => {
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
    [
      'a mark while the table is still shown',
      (view: Seen) => view.phase === 'observe',
      { type: 'mark', cell: 0 },
      '그림을 살펴보는 단계가 끝나면 위치를 표시할 수 있어요.',
    ],
    [
      'an unknown move while marking',
      marking,
      { type: 'golden-probe' },
      '지금은 이 행동을 할 수 없어요. 내 차례와 화면에 표시된 선택지를 확인해 주세요.',
    ],
  ] as const)(
    'refuses %s midway with the legacy reason, the state unchanged',
    (_name, when, move, reason) => {
      const record = defined(records[0]);
      const middle = record.steps.findIndex(
        (step, index) => index >= record.steps.length / 3 && when(step.views['0'] as Seen),
      );
      expect(middle).toBeGreaterThan(0);
      const state = JSON.parse(
        JSON.stringify(stateAt(asRecorded(engine), record, middle)),
      ) as Parameters<typeof engine.act>[0];
      const before = JSON.stringify(state);
      const refused = engine.act(state, 0, move, defined(record.steps[middle]).now);
      expect(isRejection(refused) && refused.reason).toBe(reason);
      expect(JSON.stringify(state)).toBe(before);
    },
  );

  it('refuses a sixth mark with the legacy reason', () => {
    const record = defined(records[0]);
    const at = record.steps.findIndex((step) => marking(step.views['0'] as Seen));
    let state = stateAt(asRecorded(engine), record, at) as Parameters<typeof engine.act>[0];
    for (const cell of [0, 1, 2, 3, 4, 5]) {
      const outcome = engine.act(state, 0, { type: 'mark', cell }, defined(record.steps[at]).now);
      if (cell < 5 && !isRejection(outcome)) state = outcome.state;
      if (cell === 5) {
        expect(isRejection(outcome) && outcome.reason).toBe(
          '다른 곳은 다섯 군데까지 표시할 수 있어요. 표시 하나를 지우고 다시 골라 주세요.',
        );
      }
    }
  });

  it('gives the room its result by seat index', () => {
    const record = defined(records[2]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as Parameters<
      typeof engine.result
    >[0];
    const legacy = defined(record.steps.at(-1)).result as {
      scores: Record<string, number>;
      messages: Record<string, string>;
    };
    expect(engine.result(state)).toEqual({
      scores: ['p0', 'p1', 'p2'].map((id) => legacy.scores[id]),
      messages: ['p0', 'p1', 'p2'].map((id) => legacy.messages[id]),
    });
  });
});
