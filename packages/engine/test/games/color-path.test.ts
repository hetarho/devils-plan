import { describe, expect, it } from 'vitest';
import engine from '../../src/games/color-path.ts';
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

const records = goldenRecords('color-path');

interface Seen {
  phase: string;
  title: string;
  groups: { controls: { action?: { type: string } }[] }[];
}

const myPlace = (view: Seen) => view.phase === 'place' && view.groups.length > 0;
const myProof = (view: Seen) =>
  view.phase === 'proof' &&
  view.groups.some((group) => group.controls.some((control) => control.action?.type === 'undo'));

describe('color-path golden records', () => {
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
      'a piece on an occupied cell',
      myPlace,
      (state: Parameters<typeof engine.act>[0]) => ({
        type: 'place',
        color: 13,
        cell: state.pairs.flatMap((pair) => pair.ends)[0],
      }),
      '이번 차례에 쓰지 않은 색을 골라 비어 있는 칸에 놓아 주세요.',
    ],
    [
      'a trace step off the route',
      myProof,
      (state: Parameters<typeof engine.act>[0]) => ({
        type: 'trace',
        cell: defined(state.route?.cells[0]),
      }),
      '현재 경로와 맞닿은 빈 칸이나 연결할 같은 색 끝점을 골라 주세요.',
    ],
    [
      'ending a short route',
      myProof,
      () => ({ type: 'end-trace' }),
      '끝점이 하나인 색은 여섯 칸 이상 이어야 해요.',
    ],
    [
      'an unknown move in the proof',
      myProof,
      () => ({ type: 'golden-probe' }),
      '지금은 이 행동을 할 수 없어요. 내 차례와 화면에 표시된 선택지를 확인해 주세요.',
    ],
  ] as const)(
    'refuses %s midway with the legacy reason, the state unchanged',
    (_name, when, move, reason) => {
      const record = defined(records[1]);
      const middle = record.steps.findIndex(
        (step, index) => index >= record.steps.length / 4 && when(step.views['0'] as Seen),
      );
      expect(middle).toBeGreaterThan(0);
      const state = JSON.parse(
        JSON.stringify(stateAt(asRecorded(engine), record, middle)),
      ) as Parameters<typeof engine.act>[0];
      const before = JSON.stringify(state);
      const refused = engine.act(state, 0, move(state), defined(record.steps[middle]).now);
      expect(isRejection(refused) && refused.reason).toBe(reason);
      expect(JSON.stringify(state)).toBe(before);
    },
  );

  it('gives the room its result by seat index', () => {
    const record = defined(records[0]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as Parameters<
      typeof engine.result
    >[0];
    const legacy = defined(record.steps.at(-1)).result as {
      scores: Record<string, number>;
      messages: Record<string, string>;
    };
    expect(engine.result(state)).toEqual({
      scores: ['p0', 'p1'].map((id) => legacy.scores[id]),
      messages: ['p0', 'p1'].map((id) => legacy.messages[id]),
    });
  });
});
