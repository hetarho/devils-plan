import { describe, expect, it } from 'vitest';
import {
  FIT,
  FRAME,
  cubeColumns,
  cubeLabel,
  cupFrame,
  dockOf,
  facing,
  gradationLayout,
  gradationEvents,
  gradationFaces,
  hiddenCups,
  lastRound,
  myCups,
  plates,
  roundLabel,
  largestFit,
  standOf,
  standOpen,
  widthCaps,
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
    expect(lastRound(after)).toEqual({ round: 1, winner: '둘' });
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

describe('gradationEvents', () => {
  const trayOf = (tray: number[], locked = false) => ({
    tray,
    used: [],
    total: 0,
    locked,
    cubes: cubes(tray, !locked),
  });
  const firstPlay = { id: 'p0', cup: 0, value: 1 };
  const secondPlay = { id: 'p1', cup: 3, value: 5 };
  const playing = (stand: GradationTable['stand'], round = 0) =>
    table({ phase: 'play-cup', actor: 'p1', round, stand, mine: null });
  const revealed = table({
    phase: 'reveal-cups',
    round: 1,
    stand: [firstPlay, secondPlay],
    samples: [{ cups: [firstPlay, secondPlay], winner: 'p1' }],
    mine: null,
  });

  it('yields nothing for the first view, the same table twice, a rematch or a jump', () => {
    expect(gradationEvents(null, table(), 'p0')).toEqual([]);
    expect(gradationEvents(table(), table(), 'p0')).toEqual([]);
    expect(gradationEvents(revealed, revealed, 'p0')).toEqual([]);
    expect(gradationEvents(table({ phase: 'finished' }), table(), 'p0')).toEqual([]);
    expect(gradationEvents(table({ duel: 3 }), table({ duel: 1 }), 'p0')).toEqual([]);
    expect(gradationEvents(table({ duel: 1 }), table({ duel: 4 }), 'p0')).toEqual([]);
  });

  it('a cube dropped into or taken out of my arrangement names its cup', () => {
    const before = table({ mine: trayOf([1, 4]) });
    expect(gradationEvents(before, table({ mine: trayOf([1, 3, 4]) }), 'p0')).toEqual([
      { kind: 'cube-in', id: 'p0', cup: 1, value: 3 },
    ]);
    expect(gradationEvents(before, table({ mine: trayOf([1, 4, 9]) }), 'p0')).toEqual([
      { kind: 'cube-in', id: 'p0', cup: 2, value: 9 },
    ]);
    expect(gradationEvents(before, table({ mine: trayOf([4]) }), 'p0')).toEqual([
      { kind: 'cube-out', id: 'p0', cup: 0, value: 1 },
    ]);
    expect(gradationEvents(before, table({ mine: null }), '')).toEqual([]);
  });

  it('a screen closing is seen on both seats, the second with the first cup play', () => {
    const closing = table({
      mine: trayOf([1, 4], true),
      pair: [
        { id: 'p0', name: '하나', captures: 0, locked: true, left: [2, 2, 2, 1] },
        { id: 'p1', name: '둘', captures: 0, locked: false, left: [2, 2, 2, 1] },
      ],
    });
    expect(gradationEvents(table(), closing, 'p0')).toEqual([{ kind: 'screen-closed', id: 'p0' }]);
    expect(gradationEvents(closing, playing([]), 'p0')).toEqual([
      { kind: 'screen-closed', id: 'p1' },
    ]);
  });

  it('a cup set on the stand slides once, the rival cup without its number', () => {
    const one = playing([{ id: 'p0', cup: 0, value: null }]);
    expect(gradationEvents(playing([]), one, 'p1')).toEqual([
      { kind: 'cup-played', id: 'p0', cup: 0 },
    ]);
    expect(gradationEvents(one, one, 'p1')).toEqual([]);
  });

  it('the second cup lifts both at the reveal and marks the round winner', () => {
    const one = playing([{ id: 'p0', cup: 0, value: 1 }]);
    expect(gradationEvents(one, revealed, 'p0')).toEqual([
      { kind: 'cup-played', id: 'p1', cup: 3 },
      { kind: 'reveal', round: 1 },
      { kind: 'round-won', id: 'p1', cup: 3, round: 1 },
    ]);
  });

  it('a round with equal cubes is drawn and the next round slides its cups again', () => {
    const drawn = table({
      ...revealed,
      samples: [{ cups: [firstPlay, { ...secondPlay, value: 1 }], winner: null }],
    });
    expect(gradationEvents(playing([firstPlay]), drawn, 'p0').map((event) => event.kind)).toEqual([
      'cup-played',
      'reveal',
      'round-drawn',
    ]);
    const next = playing([{ id: 'p1', cup: 2, value: null }], 1);
    expect(gradationEvents(revealed, next, 'p0')).toEqual([
      { kind: 'cup-played', id: 'p1', cup: 2 },
    ]);
  });

  it('a settled duel raises its winner, a drawn one is replayed, two in a row end the match', () => {
    const last = table({
      phase: 'reveal-cups',
      round: 7,
      stand: [firstPlay, secondPlay],
      samples: Array.from({ length: 7 }, () => ({ cups: [firstPlay, secondPlay], winner: 'p1' })),
    });
    const won = table({
      duel: 2,
      log: [{ names: ['하나', '둘'], totals: [2, 5], winner: '둘' }],
    });
    expect(gradationEvents(last, won, 'p0')).toEqual([{ kind: 'duel-won', id: 'p1', name: '둘' }]);
    const tied = table({ duel: 2, log: [{ names: ['하나', '둘'], totals: [3, 3], winner: null }] });
    expect(gradationEvents(last, tied, 'p0')).toEqual([{ kind: 'duel-drawn' }]);
    const over = table({
      phase: 'finished',
      stand: [firstPlay, secondPlay],
      round: 7,
      samples: last.samples,
      seats: table().seats.map((seat) => (seat.id === 'p1' ? { ...seat, streak: 2 } : seat)),
      log: [{ names: ['하나', '둘'], totals: [2, 5], winner: '둘' }],
    });
    expect(gradationEvents(last, over, 'p0')).toEqual([
      { kind: 'duel-won', id: 'p1', name: '둘' },
      { kind: 'match-won', id: 'p1', name: '둘', streak: 2 },
    ]);
  });
});

describe('the table fit (T328)', () => {
  it('lays a short, wide stage out sideways and every other stage stacked', () => {
    expect(gradationLayout(844, 300)).toBe('landscape');
    expect(gradationLayout(800, 520)).toBe('landscape');
    expect(gradationLayout(800, 540)).toBe('portrait');
    expect(gradationLayout(700, 480)).toBe('portrait');
    expect(gradationLayout(390, 600)).toBe('portrait');
    expect(gradationLayout(940, 670)).toBe('portrait');
  });

  it('caps the cups by seven across and the stand and cubes by five across in portrait', () => {
    const phone = widthCaps(358, 'portrait');
    expect(phone.cup).toBe(Math.floor((358 - 16 - FIT.screenRow) / 7));
    expect(phone.cup).toBeGreaterThanOrEqual(FIT.minCup.portrait);
    expect(phone.big).toBeGreaterThanOrEqual(phone.cup);
    expect(widthCaps(2000, 'portrait')).toEqual({ cup: FIT.maxCup, big: FIT.maxBig });
    const desk = widthCaps(934, 'portrait', 657);
    expect(desk.cup).toBe(65);
    expect(desk.big).toBe(Math.floor(65 * FIT.bigOverCup));
  });

  it('fits fourteen cups and the stand in one row in landscape', () => {
    const side = widthCaps(804, 'landscape');
    expect(side.cup).toBe(side.big);
    expect(side.cup).toBeGreaterThanOrEqual(FIT.minCup.landscape);
    expect(14 * side.cup + 2.5 * side.cup + 2 * FIT.screenRow).toBeLessThanOrEqual(
      804 - FIT.rootPad,
    );
  });

  it('leaves the stand its two captions between the screens of a short phone', () => {
    const side = widthCaps(651, 'landscape');
    expect(side.cup).toBe(FIT.minCupArtBox);
    expect(
      14 * side.cup + FIT.standWords + 2 * FIT.screenRow + 2 * FIT.duelGap,
    ).toBeLessThanOrEqual(651 - FIT.rootPad);
  });

  it('keeps a plate for every seat only where one row holds them', () => {
    expect(gradationFaces(304, 'portrait', 3)).toEqual({ compact: true, tight: true });
    expect(gradationFaces(543, 'portrait', 2)).toEqual({ compact: true, tight: true });
    expect(gradationFaces(584, 'portrait', 3)).toEqual({ compact: false, tight: false });
    expect(gradationFaces(584, 'portrait', 4)).toEqual({ compact: true, tight: false });
    expect(gradationFaces(996, 'portrait', 6)).toEqual({ compact: false, tight: false });
    expect(gradationFaces(996, 'portrait', 7)).toEqual({ compact: true, tight: false });
    expect(gradationFaces(828, 'landscape', 3)).toEqual({ compact: true, tight: true });
  });

  it('docks the ten cubes in one row only where they fit', () => {
    expect(cubeColumns(358, 64)).toBe(5);
    expect(cubeColumns(934, 80)).toBe(10);
    expect(cubeColumns(10 * 50 + 36 + FIT.rootPad, 50)).toBe(10);
    expect(cubeColumns(10 * 50 + 35 + FIT.rootPad, 50)).toBe(5);
  });

  it('finds the largest size that fits', () => {
    expect(largestFit(44, 88, (size) => size <= 61)).toBe(61);
    expect(largestFit(44, 88, () => true)).toBe(88);
    expect(largestFit(44, 88, () => false)).toBe(44);
    expect(largestFit(36, 36, () => false)).toBe(36);
  });
});
