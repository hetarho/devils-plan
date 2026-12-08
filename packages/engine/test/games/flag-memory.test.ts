import { describe, expect, it } from 'vitest';
import engine from '../../src/games/flag-memory.ts';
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

const records = goldenRecords('flag-memory');

describe('flag-memory golden records', () => {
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

  it('refuses moves out of turn midway with the legacy reason, the state unchanged', () => {
    const record = defined(records[0]);
    const now = defined(record.steps[0]).now;
    const state = JSON.parse(JSON.stringify(stateAt(asRecorded(engine), record, 0))) as Parameters<
      typeof engine.act
    >[0];
    const before = JSON.stringify(state);
    const solution = defined(state.quiz[0]).sample as string[];
    for (const [seat, move, reason] of [
      [
        0,
        { request: 'draft', value: [] },
        '지금은 국기를 고를 수 없어요. 관찰과 선택 시간을 확인해 주세요.',
      ],
      [0, { request: 'answer', value: solution }, '관찰 시간이 끝난 뒤 제출할 수 있습니다.'],
      [0, { request: 'reveal' }, '진행 중인 라운드에 답을 제출해 주세요.'],
      [0, { request: 'next' }, '현재 라운드가 채점된 후 진행할 수 있습니다.'],
      [1, { request: 'next' }, '방장만 진행할 수 있습니다.'],
      [0, { request: 'golden-probe' }, UNAVAILABLE],
    ] as const) {
      const refused = engine.act(state, seat, move, now);
      expect(isRejection(refused) && refused.reason).toBe(reason);
    }
    expect(JSON.stringify(state)).toBe(before);
  });

  it('keeps a draft and grades it when the answer window closes', () => {
    const record = defined(records[0]);
    const open = record.steps.findIndex(
      (step) => (step.views['0'] as { puzzle: { phase: string } }).puzzle.phase === 'choose',
    );
    let state = stateAt(asRecorded(engine), record, open) as Parameters<typeof engine.act>[0];
    const now = defined(record.steps[open]).now;
    const solution = defined(state.quiz[0]).sample as string[];
    const drafted = engine.act(state, 0, { request: 'draft', value: [solution[0], 'xx'] }, now);
    expect(isRejection(drafted) && drafted.reason).toBe('제시된 국기 중에서 선택해 주세요.');
    const kept = engine.act(state, 0, { request: 'draft', value: [defined(solution[0])] }, now);
    if (isRejection(kept)) throw new Error(kept.reason);
    state = kept.state;
    const view = engine.view(state, 0) as { puzzle: { draft: string[] } };
    expect(view.puzzle.draft).toEqual([solution[0]]);
    const closed = engine.advance(state, defined(state.answerUntil));
    const seen = engine.view(closed.state, 0) as { stage: string; feedback: { hits: number } };
    expect(seen.stage).toBe('reveal');
    expect(seen.feedback.hits).toBe(1);
  });

  it('plays an extra round for a tie at the fewest hits and gives the room its result', () => {
    const ended = records.map((record) => {
      const last = record.steps.length - 1;
      return {
        record,
        last,
        state: stateAt(asRecorded(engine), record, last) as Parameters<typeof engine.result>[0],
      };
    });
    const tied = defined(ended.find(({ state }) => state.flagTieRound !== undefined));
    const { record, last, state } = tied;
    expect(state.flagTieRound).toBe(3);
    const legacy = defined(record.steps[last]).result as {
      score: number;
      message: string | null;
    }[];
    expect(engine.result(state)).toEqual({
      scores: legacy.map((entry) => Math.min(1, entry.score / 3)),
      messages: legacy.map((entry) => entry.message),
    });
  });
});
