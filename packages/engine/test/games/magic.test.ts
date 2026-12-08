import { describe, expect, it } from 'vitest';
import engine, { type MagicState } from '../../src/games/magic.ts';
import { levelRows, levelValues } from '../../src/levels.ts';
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
    const onOne = engine.act(
      restored,
      0,
      { type: 'place', block: 3, cell: (restored.size - 1) / 2 },
      20,
    );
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

  it('holds the size, placed tiles and limit of each step in the level rows', () => {
    const steps = ['1', '2', '3', '4', '5'] as const;
    expect(steps.map((step) => levelValues('magic', step).size)).toEqual([3, 5, 5, 7, 7]);
    expect(steps.map((step) => levelValues('magic', step).given)).toEqual([0, 8, 0, 12, 0]);
    expect(steps.map((step) => levelValues('magic', step).limit)).toEqual([10, 30, 30, 60, 60]);
    expect(levelRows('magic', '4').rows.map((row) => row.text)).toEqual(['7×7', '12개', '60분']);
    for (const step of steps) {
      const { size, given, limit } = levelValues('magic', step);
      const state = engine.create({ difficulty: step }, 3, [{ name: 'a', bot: false }], 1000).state;
      const cells = state.players[0]?.cells ?? [];
      expect(state.size).toBe(size);
      expect(cells).toHaveLength(Number(size) ** 2);
      // The 1 plus the placed tiles.
      expect(cells.filter(Boolean)).toHaveLength(Number(given) + 1);
      expect(cells[(Number(size) - 1) / 2]).toBe(1);
      expect(state.dueAt - 1000).toBe(Number(limit) * 60_000);
    }
  });

  it.each([
    ['1', 3],
    ['3', 5],
    ['5', 7],
  ] as const)(
    'deals a magic square with the 1 at the top centre over 500 seeds at step %s',
    (step, size) => {
      const constant = (size * (size ** 2 + 1)) / 2;
      const seen = new Set<string>();
      // Spread seeds: the generator's first draw barely moves between neighbouring seeds.
      for (let at = 1; at <= 500; at += 1) {
        const seed = Math.imul(at, 2654435761) >>> 0;
        const { solution } = engine.create(
          { difficulty: step },
          seed,
          [{ name: 'a', bot: false }],
          0,
        ).state;
        expect([...solution].sort((a, b) => a - b)).toEqual(
          Array.from({ length: size ** 2 }, (_, i) => i + 1),
        );
        expect(solution[(size - 1) / 2]).toBe(1);
        const rows = Array.from({ length: size }, (_, y) =>
          solution.slice(y * size, y * size + size),
        );
        const sums = [
          ...rows.map((row) => row.reduce((a, b) => a + b, 0)),
          ...Array.from({ length: size }, (_, x) => rows.reduce((a, row) => a + (row[x] ?? 0), 0)),
          rows.reduce((a, row, i) => a + (row[i] ?? 0), 0),
          rows.reduce((a, row, i) => a + (row[size - 1 - i] ?? 0), 0),
        ];
        expect(new Set(sums)).toEqual(new Set([constant]));
        seen.add(solution.join());
      }
      // 3×3 is the Lo Shu square and its mirror image; the others vary.
      if (size === 3) expect([...seen].sort()).toEqual(['6,1,8,7,5,3,2,9,4', '8,1,6,3,5,7,4,9,2']);
      else expect(seen.size).toBeGreaterThan(100);
    },
  );

  it.each(['1', '3', '5'] as const)(
    'passes any magic arrangement at step %s, not only the dealt one',
    (step) => {
      const state = engine.create({ difficulty: step }, 11, [{ name: 'a', bot: false }], 0).state;
      const { size, solution } = state;
      // The mirror image keeps the 1 at the top centre and every line sum.
      const mirror = solution.map((_, cell) => {
        const x = cell % size;
        return solution[cell - x + (size - 1 - x)] ?? 0;
      });
      expect(mirror).not.toEqual(solution);
      const player = state.players[0];
      if (!player) throw new Error('no challenger');
      // Hand the challenger the mirror image but for its last open square, whose tile waits in the tray.
      const open = mirror.length - 1;
      player.cells = mirror.map((block, cell) => (cell === open ? null : block));
      const last = mirror[open];
      expect(state.phase).toBe('work');
      expect(apply(state, { type: 'place', block: last, cell: open }, 5).phase).toBe('reward');
      // A square that is full but not magic is not passed.
      const wrong = apply(state, { type: 'place', block: 2, cell: open }, 5);
      expect(wrong.phase).toBe('work');
    },
  );

  it.each([
    ['1', '3×3 시험판', '숫자 타일 1~9를', '10분 안에'],
    ['3', '5×5 시험판', '숫자 타일 1~25를', '30분 안에'],
    ['5', '7×7 시험판', '숫자 타일 1~49를', '60분 안에'],
  ] as const)('writes the size and the time in the view at step %s', (step, label, tiles, time) => {
    const state = engine.create({ difficulty: step }, 2, [{ name: 'a', bot: false }], 0).state;
    const view = engine.view(state, 0) as { help: string; boards: { label: string }[] };
    expect(view.boards[0]?.label).toBe(label);
    expect(view.help).toContain(tiles);
    expect(view.help).toContain(time);
    const late = engine.advance(state, state.dueAt).state;
    expect(late.result?.messages?.p0).toBe(`${time} 마방진을 완성하지 못했어요.`);
  });

  it.each(['1', '2', '3', '4', '5'] as const)(
    'lets a computer challenger finish the test at step %s and take the pieces',
    (step) => {
      let state = engine.create(
        { difficulty: step, botDifficulty: 'beginner' },
        5,
        [{ name: 'bot', bot: true, botDifficulty: 'beginner' }],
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
    },
  );

  it('fails the test after an hour and when the challenger leaves', () => {
    const human = engine.create({ difficulty: 'normal' }, 7, [{ name: 'a', bot: false }], 0).state;
    const late = engine.advance(human, 30 * 60 * 1000).state;
    expect(late.result?.messages?.p0).toBe('30분 안에 마방진을 완성하지 못했어요.');
    expect(engine.result(late)?.scores).toEqual([0]);
    const left = engine.leave(human, 0, 5).state;
    expect(left.passed).toBe(false);
  });
});
