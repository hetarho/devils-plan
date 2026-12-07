import { describe, expect, it } from 'vitest';
import engine from '../../src/games/card-program.ts';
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

const records = goldenRecords('card-program');

interface Seen {
  phase: string;
  title: string;
}

describe('card-program golden records', () => {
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
      'a move to a square the face-up card cannot reach',
      (view: Seen) => view.title === '내 말 이동',
      { type: 'move', from: -1, to: -1 },
      '공개된 이동 카드로 갈 수 있는 칸을 골라 주세요.',
    ],
    [
      'an unknown move on my turn',
      (view: Seen) => view.title === '내 말 이동',
      { type: 'golden-probe' },
      '지금은 이 행동을 할 수 없어요. 내 차례와 화면에 표시된 선택지를 확인해 주세요.',
    ],
    [
      'a card placed while the rival moves',
      (view: Seen) => view.phase === 'move' && view.title !== '내 말 이동',
      { type: 'card', card: 0 },
      '지금은 이 행동을 할 수 없어요. 내 차례와 화면에 표시된 선택지를 확인해 주세요.',
    ],
  ] as const)(
    'refuses %s midway with the legacy reason, the state unchanged',
    (_name, when, move, reason) => {
      const record = defined(records[0]);
      const middle = record.steps.findIndex(
        (step, index) => index >= record.steps.length / 4 && when(step.views['0'] as Seen),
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

  it('refuses an early seal with the legacy reason', () => {
    const record = defined(records[0]);
    const state = stateAt(asRecorded(engine), record, 0) as Parameters<typeof engine.act>[0];
    const refused = engine.act(state, 0, { type: 'seal' }, defined(record.steps[0]).now);
    expect(isRejection(refused) && refused.reason).toBe(
      '필요한 이동 카드를 모두 배치한 뒤 봉인해 주세요.',
    );
  });

  it('inserts, exchanges and appends cards in the order (GAMES-18)', () => {
    const record = defined(records[0]);
    const now = defined(record.steps[0]).now;
    let state = stateAt(asRecorded(engine), record, 0) as Parameters<typeof engine.act>[0];
    const seat = state.seats.find((player) => player.id === 'p0');
    const play = (move: Record<string, unknown>) => {
      const outcome = engine.act(state, 0, move, now);
      if (isRejection(outcome)) throw new Error(outcome.reason);
      state = outcome.state;
      return defined(state.seats.find((player) => player.id === 'p0')).program;
    };
    expect(seat?.program).toEqual([]);
    play({ type: 'card', card: 0 });
    play({ type: 'card', card: 1 });
    expect(play({ type: 'place-card', card: 2, index: 0 })).toEqual([2, 0, 1]);
    expect(play({ type: 'place-card', card: 1, from: 2, index: 0 })).toEqual([1, 0, 2]);
    expect(play({ type: 'place-card', card: 1, from: 0, index: 3 })).toEqual([0, 2, 1]);
    expect(play({ type: 'return-card', card: 2, from: 1 })).toEqual([0, 1]);
  });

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
