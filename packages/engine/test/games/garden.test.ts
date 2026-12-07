import { describe, expect, it } from 'vitest';
import engine, {
  gardenPlacement,
  gardenTerrain,
  validGardenTrim,
  type GardenState,
} from '../../src/games/garden.ts';
import { isRejection } from '../../src/types.ts';
import { expectGolden } from '../golden.ts';
import { defined, goldenRecords, recordName, roundTripping, stateAt } from './replay.ts';

const records = goldenRecords('garden');
type State = GardenState;

describe('garden golden records', () => {
  it('holds every recorded seat count and bot level', () => {
    expect(records.map(recordName)).toHaveLength(12);
    expect(new Set(records.map((record) => record.seats.length))).toEqual(new Set([2, 3, 4]));
    expect(new Set(records.map((record) => record.seats[1]?.botDifficulty))).toEqual(
      new Set(['easy', 'normal', 'hard', 'expert']),
    );
  });

  it.each(records.map((record) => [recordName(record), record] as const))(
    'reproduces %s',
    (_name, record) => {
      expectGolden(engine, record);
    },
  );

  it.each(records.map((record) => [recordName(record), record] as const))(
    'reproduces %s with the state round-tripped through JSON',
    (_name, record) => {
      expectGolden(roundTripping(engine), record);
    },
  );

  it('does not reproduce a record from another seed', () => {
    const record = defined(records[3]);
    expect(() => {
      expectGolden(engine, { ...record, seed: record.seed + 1 });
    }).toThrow();
  });

  it('continues from a state restored before a placement and refuses a wrong move with the state unchanged', () => {
    const record = defined(records.find((entry) => entry.seats.length === 4));
    const placing = record.steps.findIndex(
      (step) =>
        step.input.kind === 'act' &&
        step.accepted === true &&
        (step.input.action as { action: string }).action === 'place',
    );
    const live = stateAt(engine, record, placing - 1) as State;
    const restored = JSON.parse(JSON.stringify(live)) as State;
    const move = defined(record.steps[placing]);
    const now = move.now;
    const before = JSON.stringify(restored);

    const outside = engine.act(restored, 0, { action: 'place', x: -5, y: -5, rotation: 0 }, now);
    expect(isRejection(outside) && outside.reason).toBe(
      '잔디가 판 밖으로 나가거나 다른 잔디 또는 시설물과 겹치지 않는 위치에 놓아 주세요.',
    );
    const early = engine.act(
      restored,
      1,
      move.input.kind === 'act' ? move.input.action : null,
      now,
    );
    expect(isRejection(early) && early.reason).toBe('내 차례가 되면 공원에 놓을 수 있어요.');
    const unknown = engine.act(restored, 0, { action: 'golden-probe' }, now);
    expect(isRejection(unknown) && unknown.reason).toMatch(/^지금은 이 행동을 할 수 없어요/);
    const stranger = engine.act(restored, 9, { action: 'pass' }, now);
    expect(isRejection(stranger)).toBe(true);
    expect(JSON.stringify(restored)).toBe(before);

    const input = move.input.kind === 'act' ? move.input : null;
    if (!input) throw new Error('the recorded placement is not an act');
    const next = engine.act(restored, input.seat, input.action, now);
    const direct = engine.act(live, input.seat, input.action, now);
    if (isRejection(next) || isRejection(direct))
      throw new Error('the recorded placement was refused');
    expect(JSON.stringify(next.state)).toBe(JSON.stringify(direct.state));
    expect(engine.view(next.state, 0)).toEqual(move.views['0']);
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('settles the points of every seat once the stage is finished', () => {
    for (const record of records) {
      const last = defined(record.steps.at(-1));
      const state = stateAt(engine, record, record.steps.length - 1) as State;
      expect(engine.result(state)).toEqual(last.result);
      const early = stateAt(engine, record, 0) as State;
      expect(engine.result(early)).toBeNull();
    }
  });
});

describe('garden rules', () => {
  it('keeps one connected lawn and the numbered cell when a defender trims', () => {
    expect(validGardenTrim(9, [])).toBe(true);
    expect(validGardenTrim(9, [0, 1])).toBe(true);
    expect(validGardenTrim(9, [0, 1, 2])).toBe(false);
    expect(validGardenTrim(9, [7])).toBe(true);
    expect(validGardenTrim(9, [8])).toBe(false);
    expect(validGardenTrim(9, [4])).toBe(false);
    expect(validGardenTrim(9, 'x')).toBe(false);
  });

  it('lets a ring cell cover a tree and turf cover a manhole', () => {
    const tree = gardenTerrain([{ x: 5, y: 5, kind: 'tree' }], []);
    expect(gardenPlacement(9, 0, 4, 4, tree).valid).toBe(true);
    expect(gardenPlacement(9, 0, 5, 5, tree).valid).toBe(false);
    const hole = gardenTerrain(
      [
        { x: 1, y: 1, kind: 'plus' },
        { x: 2, y: 1, kind: 'minus' },
      ],
      [],
    );
    const placed = gardenPlacement(9, 0, 1, 1, hole);
    expect(placed.valid).toBe(true);
    expect(placed.bonus).toBe(0);
    expect(
      gardenPlacement(9, 0, 1, 1, gardenTerrain([{ x: 1, y: 1, kind: 'plus' }], [])).bonus,
    ).toBe(1);
  });
});
