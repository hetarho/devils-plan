import { describe, expect, it } from 'vitest';
import type { GameEngine } from '../src/types.ts';
import { expectGolden, firstGoldenDifference, type GoldenRecord } from './golden.ts';

interface Toy {
  total: number;
  turn: number;
  dueAt: number;
  result: { scores: number[] } | null;
}

// A counting game: seats add 1–3 in turn; an idle turn adds 1 at its deadline; reaching 6 ends it.
const toy = (step = 1): GameEngine<Toy, number, unknown, null> => {
  const settle = (state: Toy, add: number, now: number): Toy => {
    const total = state.total + add;
    const turn = 1 - state.turn;
    const result =
      total >= 6 ? { scores: [state.turn === 0 ? 1 : 0, state.turn === 1 ? 1 : 0] } : null;
    return { total, turn, dueAt: now + 1000, result };
  };
  return {
    id: 'toy',
    version: 1,
    create: (_options, _seed, _seats, now) => ({
      state: { total: 0, turn: 0, dueAt: now + 1000, result: null },
      deadline: now + 1000,
    }),
    act: (state, seat, action, now) => {
      if (seat !== state.turn) return { reason: 'not your turn' };
      if (action < 1 || action > 3) return { reason: 'add 1 to 3' };
      const next = settle(state, action, now);
      return { state: next, deadline: next.dueAt };
    },
    advance: (state, now) => {
      const next = now >= state.dueAt && !state.result ? settle(state, step, now) : state;
      return { state: next, deadline: next.dueAt };
    },
    leave: (state) => ({ state, deadline: state.dueAt }),
    view: (state, viewer) => ({ total: state.total, mine: viewer === state.turn }),
  };
};

const views = (total: number, turn: number) => ({
  '0': { total, mine: turn === 0 },
  '1': { total, mine: turn === 1 },
  spectator: { total, mine: false },
});

const record: GoldenRecord = {
  id: 'toy',
  options: null,
  seed: 7,
  seats: [
    { name: 'a', bot: false },
    { name: 'b', bot: true },
  ],
  actSeat: 0,
  steps: [
    { now: 0, input: { kind: 'create' }, views: views(0, 0), result: null },
    {
      now: 10,
      input: { kind: 'act', seat: 0, action: 3 },
      accepted: true,
      views: views(3, 1),
      result: null,
    },
    {
      now: 20,
      input: { kind: 'act', seat: 0, action: 1 },
      accepted: 'not your turn',
      views: views(3, 1),
      result: null,
    },
    { now: 1010, input: { kind: 'advance' }, views: views(4, 0), result: null },
    {
      now: 1020,
      input: { kind: 'act', seat: 0, action: 2 },
      accepted: true,
      views: views(6, 1),
      result: { scores: [1, 0] },
    },
  ],
};

describe('expectGolden', () => {
  it('passes when the engine reproduces its record', () => {
    expect(() => {
      expectGolden(toy(), record);
    }).not.toThrow();
  });

  it('reports the first differing step, viewer and path', () => {
    expect(firstGoldenDifference(toy(2), record)).toEqual({
      step: 3,
      viewer: '0',
      path: '$.total',
      expected: 4,
      actual: 5,
    });
    expect(() => {
      expectGolden(toy(2), record);
    }).toThrow(/step 3 viewer 0 at \$\.total: expected 4, got 5/);
  });

  it('reports a changed rejection as the accepted viewer', () => {
    const changed = structuredClone(record);
    changed.steps[2] = { ...record.steps[2], accepted: 'wait' } as GoldenRecord['steps'][number];
    expect(firstGoldenDifference(toy(), changed)).toMatchObject({ step: 2, viewer: 'accepted' });
  });
});
