import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import flagMemory from '../src/games/flag-memory.ts';
import type { GameEngine } from '../src/types.ts';
import { expectGolden, loadGolden } from './golden.ts';
import {
  GOLDEN_START,
  recordGolden,
  writeGolden,
  type GoldenScriptInput,
} from './golden-record.ts';
import { asRecorded, defined, goldenRecords, scriptOf } from './games/replay.ts';

interface Toy {
  total: number;
  turn: number;
  dueAt: number;
  result: { scores: number[] } | null;
}

// The counting game of golden.test.ts: seats add 1–3 in turn; an idle turn adds 1 at its deadline; 6 ends it.
const toy: GameEngine<Toy, number, unknown, null> = {
  id: 'toy',
  version: 1,
  create: (_options, _seed, _seats, now) => ({
    state: { total: 0, turn: 0, dueAt: now + 1000, result: null },
    deadline: now + 1000,
  }),
  act: (state, seat, action, now) => {
    if (seat !== state.turn) return { reason: 'not your turn' };
    const total = state.total + action;
    const next = {
      total,
      turn: 1 - state.turn,
      dueAt: now + 1000,
      result: total >= 6 ? { scores: [1, 0] } : null,
    };
    return { state: next, deadline: next.dueAt };
  },
  advance: (state, now) => {
    if (now < state.dueAt || state.result) return { state, deadline: state.dueAt };
    const next = { ...state, total: state.total + 1, turn: 1 - state.turn, dueAt: now + 1000 };
    return { state: next, deadline: next.dueAt };
  },
  leave: (state) => ({ state, deadline: state.dueAt }),
  view: (state, viewer) => ({ total: state.total, mine: viewer === state.turn }),
};

const seats = [
  { name: 'a', bot: false },
  { name: 'b', bot: true },
];

const inputs: GoldenScriptInput[] = [
  { kind: 'create' },
  { kind: 'act', seat: 0, action: 3 },
  { kind: 'act', seat: 0, action: 1 },
  { kind: 'advance' },
  { kind: 'act', seat: 0, action: 2 },
];

const base = {
  engine: toy as unknown as Parameters<typeof recordGolden>[0]['engine'],
  id: 'toy',
  options: null,
  seed: 7,
  seats,
  actSeat: 0,
};

describe('recordGolden', () => {
  const record = recordGolden({ ...base, script: (_state, index) => inputs[index] ?? null });

  it('records acceptance, every seat and spectator view and the result per step', () => {
    expect(record.steps.map((step) => step.accepted)).toEqual([
      undefined,
      true,
      'not your turn',
      undefined,
      true,
    ]);
    expect(Object.keys(defined(record.steps[0]).views).sort()).toEqual(['0', '1', 'spectator']);
    expect(defined(record.steps[3]).now).toBe(GOLDEN_START + 1000);
    expect(record.steps[4]?.result).toEqual({ scores: [1, 0] });
  });

  it('returns a record that replays through the same engine', () => {
    expect(() => {
      expectGolden(base.engine, record);
    }).not.toThrow();
  });

  it('stops a script that never ends and refuses a play before the match exists', () => {
    expect(() =>
      recordGolden({ ...base, maxSteps: 5, script: () => ({ kind: 'create' }) }),
    ).toThrow(/create|did not stop/);
    expect(() =>
      recordGolden({ ...base, maxSteps: 5, script: () => ({ kind: 'advance' }) }),
    ).toThrow(/before it created/);
    expect(() =>
      recordGolden({
        ...base,
        maxSteps: 3,
        script: (_state, index) => (index === 0 ? { kind: 'create' } : { kind: 'advance' }),
      }),
    ).toThrow(/did not stop within 3 steps/);
  });
});

describe('writeGolden', () => {
  it('writes the fixture format that loadGolden reads', () => {
    const record = recordGolden({ ...base, script: (_state, index) => inputs[index] ?? null });
    const dir = mkdtempSync(join(tmpdir(), 'golden-'));
    const file = writeGolden('toy', [record], dir);
    expect(file).toBe(join(dir, 'toy.json.gz'));
    expect(loadGolden(file)).toEqual({ id: 'toy', records: [record] });
  });
});

describe('recording an unchanged game from its fixture inputs', () => {
  it.each(goldenRecords('flag-memory').map((record, index) => [index, record] as const))(
    'gives flag-memory record %i back as the fixture has it',
    (_index, fixture) => {
      const recorded = recordGolden({
        engine: asRecorded(flagMemory),
        id: fixture.id,
        options: fixture.options,
        seed: fixture.seed,
        seats: fixture.seats,
        actSeat: fixture.actSeat,
        startAt: defined(fixture.steps[0]).now,
        script: scriptOf(fixture),
      });
      expect(recorded).toEqual(fixture);
    },
  );
});
