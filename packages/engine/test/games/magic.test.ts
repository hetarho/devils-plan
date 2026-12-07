import { describe, expect, it } from 'vitest';
import engine, { type MagicState } from '../../src/games/magic.ts';
import { UNAVAILABLE } from '../../src/games/shared/match.ts';
import { isRejection } from '../../src/types.ts';
import { expectGolden } from '../golden.ts';
import { asRecorded, defined, goldenRecords, recordName, roundTripping } from './replay.ts';

const records = goldenRecords('magic');

const started = (index = 0): MagicState => {
  const record = defined(records[index]);
  return engine.create(record.options as never, record.seed, record.seats, 0).state;
};

const apply = (state: MagicState, action: unknown, now = 0): MagicState => {
  const outcome = engine.act(state, 0, action, now);
  if (isRejection(outcome)) throw new Error(outcome.reason);
  return outcome.state;
};

/** Every open square of the challenger filled with the solution through real moves. */
function solved(state: MagicState): MagicState {
  let next = state;
  for (const [cell, block] of state.solution.entries()) {
    if (next.players[0]?.cells?.[cell] !== block)
      next = apply(next, { type: 'place', block, cell });
  }
  return next;
}

describe('magic golden records', () => {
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
});

describe('magic play', () => {
  it('continues from a state restored midway and refuses a wrong move with the state unchanged', () => {
    const state = started();
    const cell = state.solution.findIndex((_, index) => state.players[0]?.cells?.[index] === null);
    const live = apply(state, { type: 'place', block: 2, cell }, 10);
    const restored = JSON.parse(JSON.stringify(live)) as MagicState;
    expect(JSON.stringify(engine.view(restored, 0))).toBe(JSON.stringify(engine.view(live, 0)));
    expect(JSON.stringify(engine.advance(restored, 99000).state)).toBe(
      JSON.stringify(engine.advance(live, 99000).state),
    );
    const before = JSON.stringify(restored);
    const fixed = engine.act(restored, 0, { type: 'place', block: 1, cell: 0 }, 20);
    expect(isRejection(fixed) && fixed.reason).toBe(
      '1은 고정되어 있어요. 다른 숫자 블록을 골라 주세요.',
    );
    const onOne = engine.act(restored, 0, { type: 'place', block: 3, cell: 3 }, 20);
    expect(isRejection(onOne) && onOne.reason).toBe(
      '1이 고정된 칸을 피해서 보드 위에 블록을 놓아 주세요.',
    );
    const missing = engine.act(restored, 0, { type: 'retrieve', block: 49 }, 20);
    expect(isRejection(missing)).toBe(true);
    const stranger = engine.act(restored, 3, { type: 'place', block: 2, cell: 0 }, 20);
    expect(isRejection(stranger) && stranger.reason).toBe(UNAVAILABLE);
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('passes the moment the square is magic and pays the chosen reward', () => {
    const done = solved(started());
    expect(done.phase).toBe('reward');
    expect(done.dueAt).toBeGreaterThan(0);
    const pieces = apply(done, { type: 'reward', choice: 'pieces' });
    expect(pieces.phase).toBe('finished');
    expect(pieces.result?.pieces).toEqual({ p0: 10 });
    expect(engine.result(pieces)?.scores).toEqual([1]);
    const token = apply(done, { type: 'reward', choice: 'token' });
    expect(token.result?.pieces).toEqual({ p0: 0 });
    const wrong = engine.act(done, 0, { type: 'reward', choice: 'gold' }, 0);
    expect(isRejection(wrong) && wrong.reason).toBe('피스 또는 상금의 징표를 골라 주세요.');
  });

  it('deals a magic square with the 1 on its fixed square for every seed', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const { solution } = engine.create({}, seed, [{ name: 'a', bot: false }], 0).state;
      expect([...solution].sort((a, b) => a - b)).toEqual(
        Array.from({ length: 49 }, (_, i) => i + 1),
      );
      expect(solution[3]).toBe(1);
      const rows = Array.from({ length: 7 }, (_, y) => solution.slice(y * 7, y * 7 + 7));
      const sums = [
        ...rows.map((row) => row.reduce((a, b) => a + b, 0)),
        ...Array.from({ length: 7 }, (_, x) => rows.reduce((a, row) => a + (row[x] ?? 0), 0)),
        rows.reduce((a, row, i) => a + (row[i] ?? 0), 0),
        rows.reduce((a, row, i) => a + (row[6 - i] ?? 0), 0),
      ];
      expect(new Set(sums)).toEqual(new Set([175]));
    }
  });

  it('lets a computer challenger finish the test and take the pieces', () => {
    let state = engine.create(
      { difficulty: 'normal', botDifficulty: 'expert' },
      5,
      [{ name: 'bot', bot: true, botDifficulty: 'expert' }],
      0,
    ).state;
    let now = 0;
    for (let guard = 0; state.phase !== 'finished' && guard < 200; guard += 1) {
      const step = engine.advance(state, now);
      state = step.state;
      if (step.deadline === null) break;
      now = step.deadline;
    }
    expect(state.phase).toBe('finished');
    expect(state.passed).toBe(true);
  });

  it('fails the test after an hour and when the challenger leaves', () => {
    const human = engine.create({ difficulty: 'normal' }, 7, [{ name: 'a', bot: false }], 0).state;
    const late = engine.advance(human, 60 * 60 * 1000).state;
    expect(late.result?.messages?.p0).toBe('한 시간 안에 마방진을 완성하지 못했어요.');
    expect(engine.result(late)?.scores).toEqual([0]);
    const left = engine.leave(human, 0, 5).state;
    expect(left.passed).toBe(false);
  });
});
