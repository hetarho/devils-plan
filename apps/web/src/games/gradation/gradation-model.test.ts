import { describe, expect, it } from 'vitest';
import {
  FRAME,
  cubeLabel,
  cupFrame,
  dockOf,
  facing,
  hiddenCups,
  lastRound,
  myCups,
  plates,
  roundLabel,
  standOf,
  standOpen,
} from './gradation-model.ts';
import type { GradationTable } from './gradation-model.ts';

// The decisions of Gradation's screen (T322): which picture each cup takes, what the stand shows to whom, what the
// dock offers per phase and the accessible names, read from small hand-made tables in the T320 contract shape.

const cubes = (tray: number[], add: boolean) =>
  Array.from({ length: 10 }, (_, value) => ({
    value,
    left: 2 - tray.filter((used) => used === value).length,
    add: add && tray.filter((used) => used === value).length < 2,
  }));

function table(extra: Partial<GradationTable> = {}): GradationTable {
  return {
    phase: 'set-cups',
    duel: 1,
    round: 0,
    rounds: 7,
    limit: 30,
    goal: 2,
    leading: 'p0',
    actor: null,
    pair: [
      { id: 'p0', name: '하나', captures: 0, locked: false, left: [2, 2, 2, 1] },
      { id: 'p1', name: '둘', captures: 0, locked: false, left: [2, 2, 2, 1] },
    ],
    seats: [
      { id: 'p0', name: '하나', points: 0, streak: 0, left: false, waiting: null },
      { id: 'p1', name: '둘', points: 1, streak: 1, left: false, waiting: null },
      { id: 'p2', name: '셋', points: 0, streak: 0, left: false, waiting: 0 },
      { id: 'p3', name: '넷', points: 0, streak: 0, left: true, waiting: null },
    ],
    mine: { tray: [1, 4], used: [], total: 5, locked: false, cubes: cubes([1, 4], true) },
    stand: [],
    samples: [],
    log: [],
    ...extra,
  };
}

describe('cup frames', () => {
  it('takes three frames per shade, darkest at both ends, then the place', () => {
    expect(cupFrame(0, 'down')).toBe(0);
    expect(cupFrame(6, 'up')).toBe(1);
    expect(cupFrame(1, 'used')).toBe(5);
    expect(cupFrame(3, 'down')).toBe(9);
    expect(cupFrame(4, 'up')).toBe(7);
    expect(cupFrame(2, 'place')).toBe(FRAME.place);
  });
});

describe('my cups', () => {
  it('while arranging: filled cups take their cube out, empty cups take a cube in', () => {
    const cups = myCups(table(), 'p0');
    expect(cups.map((cup) => [cup.state, cup.move])).toEqual([
      ['up', 'remove'],
      ['up', 'remove'],
      ['place', 'drop'],
      ['place', 'drop'],
      ['place', 'drop'],
      ['place', 'drop'],
      ['place', 'drop'],
    ]);
    expect(cups[0]?.label).toBe('1 · 먹빛');
    expect(cups[3]?.label).toBe('빈 컵 · 백색');
  });

  it('in play: my unused cups can be picked up only on my turn, used ones show no cube', () => {
    const playing = table({
      phase: 'play-cup',
      actor: 'p0',
      mine: {
        tray: [0, 0, 1, 1, 2, 2, 3],
        used: [0],
        total: 9,
        locked: true,
        cubes: cubes([], false),
      },
    });
    const cups = myCups(playing, 'p0');
    expect(cups[0]).toMatchObject({ state: 'used', value: null, move: null, label: '비움 · 먹빛' });
    expect(cups[1]).toMatchObject({ state: 'up', value: 0, move: 'play', label: '0 · 짙은 회색' });
    expect(myCups({ ...playing, actor: 'p1' }, 'p0').every((cup) => cup.move === null)).toBe(true);
  });

  it('a spectator has no cups of its own', () => {
    expect(myCups(table({ mine: null }), '')).toEqual([]);
  });
});

describe('hidden information', () => {
  it("the rival's cups are face down, the shown ones used, never with a value", () => {
    const cups = hiddenCups(
      table({
        phase: 'play-cup',
        actor: 'p0',
        samples: [
          {
            cups: [
              { id: 'p1', cup: 3, value: 5 },
              { id: 'p0', cup: 0, value: 1 },
            ],
            winner: 'p1',
          },
        ],
        stand: [{ id: 'p1', cup: 6, value: null }],
      }),
      'p1',
    );
    expect(cups.map((cup) => cup.state)).toEqual([
      'down',
      'down',
      'down',
      'used',
      'down',
      'down',
      'used',
    ]);
    expect(cups.every((cup) => cup.value === null)).toBe(true);
  });

  it('the stand shows a rival cup only by its shade until the reveal', () => {
    const before = table({
      phase: 'play-cup',
      actor: 'p1',
      stand: [{ id: 'p0', cup: 0, value: null }],
    });
    expect(standOf(before)).toEqual([
      {
        id: 'p0',
        name: '하나',
        cup: 0,
        shade: '먹빛',
        value: null,
        frame: cupFrame(0, 'down'),
        won: false,
      },
    ]);
    expect(standOpen(before, 'p1')).toBe(true);
    expect(standOpen(before, 'p0')).toBe(false);
    const after = table({
      phase: 'reveal-cups',
      round: 1,
      stand: [
        { id: 'p0', cup: 0, value: 1 },
        { id: 'p1', cup: 3, value: 5 },
      ],
      samples: [
        {
          cups: [
            { id: 'p0', cup: 0, value: 1 },
            { id: 'p1', cup: 3, value: 5 },
          ],
          winner: 'p1',
        },
      ],
    });
    expect(standOf(after).map((cup) => [cup.value, cup.won, cup.frame])).toEqual([
      [1, false, cupFrame(0, 'up')],
      [5, true, cupFrame(3, 'up')],
    ]);
    expect(roundLabel(after)).toBe('1/7 라운드');
    expect(lastRound(after)).toBe('1라운드 둘 승');
  });
});

describe('dock and table lines', () => {
  it('offers the cubes and closes the screen only at seven', () => {
    expect(dockOf(table(), 'p0')).toEqual({ kind: 'cubes', canLock: false, total: 5, limit: 30 });
    const tray = [0, 0, 1, 1, 2, 2, 3];
    const mine = { tray, used: [], total: 9, locked: false, cubes: cubes(tray, true) };
    const full = table({ mine });
    expect(dockOf(full, 'p0')).toMatchObject({ kind: 'cubes', canLock: true });
    expect(dockOf(table({ mine: { ...mine, locked: true } }), 'p0').kind).toBe('wait');
    expect(dockOf(table({ mine: null }), '').kind).toBe('watch');
  });

  it('prompts the actor in play and tells the others whose cup it is', () => {
    const playing = table({ phase: 'play-cup', actor: 'p0' });
    expect(dockOf(playing, 'p0').kind).toBe('play');
    expect(dockOf(playing, 'p1')).toEqual({ kind: 'watch', text: '하나 님이 컵을 고르고 있어요' });
    expect(roundLabel(playing)).toBe('1/7 라운드');
    expect(roundLabel(table())).toBe('큐브 배열');
  });

  it('names cubes by number and copies left', () => {
    expect(cubeLabel({ value: 4, left: 1 })).toBe('4 · 남은 1개');
  });

  it('puts my seat nearest, and the first duel seat for a viewer outside the duel', () => {
    expect(facing(table(), 'p1').near?.id).toBe('p1');
    expect(facing(table(), 'p2').near?.id).toBe('p0');
  });

  it('gives every seat a plate with wins, streak and waiting place', () => {
    expect(plates(table(), 'p2').map((plate) => [plate.note, plate.state, plate.self])).toEqual([
      ['대결 중', 'duel', false],
      ['대결 중', 'duel', false],
      ['대기 1번', 'waiting', true],
      ['자리 비움', 'away', false],
    ]);
  });
});
