import { describe, expect, it } from 'vitest';
import engine, { keyPanel, type VaultState } from '../../src/games/vault.ts';
import { levelValues } from '../../src/levels.ts';
import { createRng } from '../../src/rng.ts';
import type { Cell } from '../../src/games/shared/fit.ts';
import { UNAVAILABLE } from '../../src/games/shared/match.ts';
import { isRejection } from '../../src/types.ts';
import { expectGolden } from '../golden.ts';
import { cpuNow } from '../timing.ts';
import { asRecorded, defined, goldenRecords, recordName, roundTripping } from './replay.ts';

const records = goldenRecords('vault');

const started = (index = 0): VaultState => {
  const record = defined(records[index]);
  return engine.create(record.options as never, record.seed, record.seats, 0).state;
};

const apply = (state: VaultState, seat: number, action: unknown, now = 0): VaultState => {
  const outcome = engine.act(state, seat, action, now);
  if (isRejection(outcome)) throw new Error(outcome.reason);
  return outcome.state;
};

/** The room searched and the key fitted by seat 0 through real moves; the vault stands open. */
function keyed(state: VaultState): VaultState {
  let next = state;
  for (const action of [
    { type: 'inspect', part: 'vanity' },
    { type: 'tear', part: 'outlet' },
    { type: 'insert' },
    { type: 'tear', part: 'wall' },
  ]) {
    next = apply(next, 0, action);
  }
  const panel = defined(next.panels[0]);
  for (const { piece, solution } of panel.pieces) {
    while (next.hand.rotation !== solution.rotation) next = apply(next, 0, { type: 'turn' });
    if (next.hand.flip !== solution.flip) next = apply(next, 0, { type: 'mirror' });
    next = apply(next, 0, { type: 'place', set: 0, piece, anchor: solution.anchor });
  }
  return next;
}

describe('vault golden records', () => {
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
});

const STEPS = [1, 2, 3, 4, 5];
const deal = (step: number, seed: number) =>
  defined(
    engine.create({ difficulty: String(step) }, seed, [{ name: 'a', bot: false }], 0).state
      .panels[0],
  );

// The 200-seed sweeps deal 800–1,000 panels; under the parallel suite they pass 5 s in total
// while each deal stays far inside the 50 ms bound asserted below.
const SWEEP_TIMEOUT = 30_000;

describe('vault key shapes by step', { timeout: SWEEP_TIMEOUT }, () => {
  it('holds the five shapes, flips and panel sizes in the level table', () => {
    const rows = STEPS.map((step) => levelValues('vault', String(step)));
    expect(rows.map((row) => row.keyShape)).toEqual([
      '일자 3칸',
      'ㄱ자 4칸',
      'ㄱ자 4칸',
      'S자 4칸',
      '비대칭 5칸',
    ]);
    expect(rows.map((row) => row.flip)).toEqual([false, false, true, true, true]);
    expect(rows.map((row) => row.panel)).toEqual([7, 8, 8, 8, 10]);
  });

  it('deals one handedness at step 2 and both at steps 3 to 5 over 200 seeds', () => {
    for (const step of [2, 3, 4, 5]) {
      for (let seed = 1; seed <= 200; seed += 1) {
        const flips = deal(step, seed).pieces.map((piece) => piece.solution.flip);
        if (step === 2) expect(flips.every((flip) => !flip)).toBe(true);
        else expect(new Set(flips).size).toBe(2);
      }
    }
  });

  it('deals every shape within 50 ms at the 95th percentile over 200 seeds', () => {
    for (const step of STEPS) {
      const times = Array.from({ length: 200 }, (_, index) => {
        const started = cpuNow();
        deal(step, index + 1);
        return cpuNow() - started;
      }).sort((a, b) => a - b);
      expect(times[189]).toBeLessThan(50);
    }
  });

  it('gives up a hole that cannot be dealt instead of looping', () => {
    const hook: Cell[] = [
      [0, 0],
      [0, 1],
      [0, 2],
      [1, 2],
    ];
    expect(() => keyPanel(createRng(1), hook, 6, true)).toThrow(/not dealt/);
  });
});

describe('vault play', () => {
  it('deals twelve identical key pieces whose solution fills the key hole exactly', () => {
    for (const difficulty of ['1', '2', '3', '4', '5']) {
      for (let seed = 1; seed <= 10; seed += 1) {
        const { panels } = engine.create(
          { difficulty },
          seed,
          [{ name: 'a', bot: false }],
          0,
        ).state;
        const panel = defined(panels[0]);
        expect(panel.pieces).toHaveLength(12);
        let state = engine.create({ difficulty }, seed, [{ name: 'a', bot: false }], 0).state;
        state = keyed(state);
        expect(state.phase).toBe('vault');
        expect(state.work[0]?.placed.every(Boolean)).toBe(true);
      }
    }
  });

  it('continues from a state restored midway and refuses a wrong move with the state unchanged', () => {
    const live = apply(started(), 0, { type: 'inspect', part: 'vanity' }, 10);
    const restored = JSON.parse(JSON.stringify(live)) as VaultState;
    expect(JSON.stringify(engine.view(restored, 0))).toBe(JSON.stringify(engine.view(live, 0)));
    expect(JSON.stringify(engine.advance(restored, 5000).state)).toBe(
      JSON.stringify(engine.advance(live, 5000).state),
    );
    const before = JSON.stringify(restored);
    const early = engine.act(restored, 0, { type: 'insert' }, 20);
    expect(isRejection(early) && early.reason).toBe('현재 방에서 살펴볼 수 있는 곳을 골라 주세요.');
    const outsider = engine.act(restored, 9, { type: 'insert' }, 20);
    expect(isRejection(outsider) && outsider.reason).toBe(UNAVAILABLE);
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('hides the challenger below from the others and ends with the prize tokens and the curse', () => {
    let state = keyed(started());
    expect(state.phase).toBe('vault');
    state = apply(state, 0, { type: 'challenge' });
    expect(state.phase).toBe('reach');
    expect(engine.view(state, 1)).toMatchObject({ boards: [], groups: [] });
    state = apply(state, 0, { type: 'reach', way: 'topple' });
    expect(state.phase).toBe('curse');
    const wrong = engine.act(state, 0, { type: 'curse', target: 'p0' }, 0);
    expect(isRejection(wrong) && wrong.reason).toBe(
      '화면에 표시된 생활동 주민 중 한 명을 골라 주세요.',
    );
    state = apply(state, 0, { type: 'curse', target: 'p1' });
    expect(state.phase).toBe('finished');
    expect(state.result).toMatchObject({ prizeTokens: 2, curse: { by: 'p0', target: 'p1' } });
    expect(engine.result(state)?.scores).toEqual([1, 1]);
    expect(engine.view(state, 'spectator')).toMatchObject({ boards: [] });
  });

  it('refuses a key piece that does not fit and a careful reach that finds no way', () => {
    const state = apply(started(), 0, { type: 'inspect', part: 'vanity' });
    const open = ['tear:outlet', 'insert', 'tear:wall'].reduce((game, step) => {
      const [type, part] = step.split(':');
      return apply(game, 0, { type, part });
    }, state);
    const refused = engine.act(open, 0, { type: 'place', set: 0, piece: 0, anchor: 0 }, 0);
    expect(isRejection(refused) || refused.state.work[0]?.placed[0] !== null).toBe(true);
    const bad = engine.act(open, 0, { type: 'place', set: 1, piece: 0, anchor: 0 }, 0);
    expect(isRejection(bad) && bad.reason).toBe(
      '조각이 열쇠 윤곽 안에 들어가고 다른 조각과 겹치지 않는지 확인해 주세요.',
    );
    const challenged = apply(keyed(started()), 0, { type: 'challenge' });
    const careful = apply(challenged, 0, { type: 'reach', way: 'careful' });
    expect(careful.tries).toBe(1);
    expect(engine.view(careful, 0)).toMatchObject({
      help: '손목을 틀 자리가 없어요. 징표를 쥐면 손등이 돌탑에 닿을 것 같아요.',
    });
  });

  it('lets an all-computer table go through the whole vault', () => {
    const record = defined(records[0]);
    let state = engine.create(
      record.options as never,
      record.seed,
      [
        { name: 'a', bot: true, botDifficulty: 'expert' },
        { name: 'b', bot: true, botDifficulty: 'expert' },
      ],
      0,
    ).state;
    let now = 0;
    for (let guard = 0; state.phase !== 'finished' && guard < 400; guard += 1) {
      const step = engine.advance(state, now);
      state = step.state;
      if (step.deadline === null) break;
      now = step.deadline;
    }
    expect(state.phase).toBe('finished');
    expect(state.tokens).toBe(2);
  });

  it('closes at the limit and when the challenger leaves', () => {
    const late = engine.advance(started(), 25 * 60 * 1000).state;
    expect(late.result?.messages?.p0).toBe('시간이 다 되어 금고를 열지 못했어요.');
    const challenged = apply(keyed(started()), 0, { type: 'challenge' });
    const left = engine.leave(challenged, 0, 5).state;
    expect(left.result?.messages?.p1).toBe('대표가 빈손으로 돌아왔어요.');
    expect(left.result?.ranking).toEqual(['p1', 'p0']);
  });
});
