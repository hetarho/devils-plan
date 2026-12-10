import { describe, expect, it, vi } from 'vitest';
import engine, { type Kind, type WallState } from '../../src/games/boundary.ts';
import { advance, fromState, playingIds, resultValues } from '../../src/games/boundary/position.ts';
import { searchRoots, type SearchRoot } from '../../src/games/boundary/search.ts';
import type { SeatInfo } from '../../src/types.ts';

// Golden moves recorded once (261209) from the lab search mcts?work=60000&reuse=0&bk=10 in botlab/games/wall/, on
// positions of seeded games whose pawns the engine expert placed and whose moves the lab search played. The port
// matched the lab on all of the scratch run positions, whole root lists included; these keep a few of them.
interface Fixture {
  name: string;
  state: {
    seats: { id: string; breaker: boolean; left: boolean }[];
    survivor?: string;
    setup: string[];
    index: number;
    duel: boolean;
    walls: string[];
    pieces: { id: string; kind: Kind; cell: number }[];
  };
  seat: string;
  expect: { move: { from: number; to: number; break?: string }; edge: string };
}

const GOLDEN: Fixture[] = [
  {
    name: '2p seed 1200 turn 0',
    state: {
      seats: [
        { id: 'p0', breaker: false, left: false },
        { id: 'p1', breaker: false, left: false },
      ],
      setup: ['p0', 'p1', 'p1', 'p0'],
      index: 0,
      duel: true,
      walls: [],
      pieces: [
        { id: 'p0', kind: 'circle', cell: 8 },
        { id: 'p0', kind: 'circle', cell: 40 },
        { id: 'p1', kind: 'circle', cell: 12 },
        { id: 'p1', kind: 'circle', cell: 36 },
        { id: 'p0', kind: 'square', cell: 11 },
        { id: 'p1', kind: 'square', cell: 17 },
        { id: 'p1', kind: 'square', cell: 39 },
        { id: 'p0', kind: 'square', cell: 29 },
      ],
    },
    seat: 'p0',
    expect: { move: { from: 8, to: 15 }, edge: '15:22' },
  },
  {
    name: '2p seed 1200 turn 9',
    state: {
      seats: [
        { id: 'p0', breaker: false, left: false },
        { id: 'p1', breaker: false, left: false },
      ],
      setup: ['p0', 'p1', 'p1', 'p0'],
      index: 1,
      duel: true,
      walls: ['15:22', '10:11', '9:10', '17:18', '16:23', '28:29', '35:36', '22:23', '38:39'],
      pieces: [
        { id: 'p0', kind: 'circle', cell: 16 },
        { id: 'p0', kind: 'circle', cell: 40 },
        { id: 'p1', kind: 'circle', cell: 12 },
        { id: 'p1', kind: 'circle', cell: 22 },
        { id: 'p0', kind: 'square', cell: 11 },
        { id: 'p1', kind: 'square', cell: 17 },
        { id: 'p1', kind: 'square', cell: 39 },
        { id: 'p0', kind: 'square', cell: 38 },
      ],
    },
    seat: 'p1',
    expect: { move: { from: 22, to: 14 }, edge: '14:15' },
  },
  {
    name: '2p seed 1200 turn 30',
    state: {
      seats: [
        { id: 'p0', breaker: false, left: false },
        { id: 'p1', breaker: false, left: false },
      ],
      setup: ['p0', 'p1', 'p1', 'p0'],
      index: 0,
      duel: true,
      walls: [
        '15:22',
        '10:11',
        '9:10',
        '17:18',
        '16:23',
        '28:29',
        '35:36',
        '22:23',
        '38:39',
        '14:15',
        '1:8',
        '25:32',
        '31:32',
        '39:40',
        '39:46',
        '32:39',
        '40:47',
        '33:34',
        '17:24',
        '15:16',
        '9:16',
        '16:17',
        '31:38',
        '2:3',
        '30:37',
        '4:5',
        '24:25',
        '18:19',
        '26:33',
        '12:19',
      ],
      pieces: [
        { id: 'p0', kind: 'circle', cell: 9 },
        { id: 'p0', kind: 'circle', cell: 40 },
        { id: 'p1', kind: 'circle', cell: 19 },
        { id: 'p1', kind: 'circle', cell: 14 },
        { id: 'p0', kind: 'square', cell: 26 },
        { id: 'p1', kind: 'square', cell: 18 },
        { id: 'p1', kind: 'square', cell: 33 },
        { id: 'p0', kind: 'square', cell: 30 },
      ],
    },
    seat: 'p0',
    expect: { move: { from: 26, to: 27 }, edge: '27:34' },
  },
  {
    name: '3p seed 1300 turn 6',
    state: {
      seats: [
        { id: 'p1', breaker: false, left: false },
        { id: 'p0', breaker: false, left: false },
        { id: 'p2', breaker: false, left: false },
      ],
      survivor: 'p0',
      setup: ['p1', 'p2', 'p2', 'p1'],
      index: 0,
      duel: true,
      walls: ['16:17', '10:11', '9:16', '28:29', '37:38', '36:37'],
      pieces: [
        { id: 'p1', kind: 'circle', cell: 9 },
        { id: 'p1', kind: 'circle', cell: 40 },
        { id: 'p2', kind: 'circle', cell: 12 },
        { id: 'p2', kind: 'circle', cell: 36 },
        { id: 'p1', kind: 'square', cell: 11 },
        { id: 'p2', kind: 'square', cell: 10 },
        { id: 'p2', kind: 'square', cell: 33 },
        { id: 'p1', kind: 'square', cell: 37 },
      ],
    },
    seat: 'p1',
    expect: { move: { from: 37, to: 30 }, edge: '29:30' },
  },
  {
    name: '3p seed 1300 turn 0',
    state: {
      seats: [
        { id: 'p1', breaker: true, left: false },
        { id: 'p0', breaker: true, left: false },
        { id: 'p2', breaker: true, left: false },
      ],
      setup: ['p1', 'p0', 'p2', 'p2', 'p0', 'p1'],
      index: 0,
      duel: false,
      walls: [],
      pieces: [
        { id: 'p1', kind: 'circle', cell: 17 },
        { id: 'p0', kind: 'circle', cell: 23 },
        { id: 'p2', kind: 'circle', cell: 30 },
        { id: 'p2', kind: 'square', cell: 10 },
        { id: 'p0', kind: 'square', cell: 38 },
        { id: 'p1', kind: 'square', cell: 3 },
      ],
    },
    seat: 'p1',
    expect: { move: { from: 17, to: 25 }, edge: '25:32' },
  },
  {
    name: '3p seed 1300 turn 20 break legal',
    state: {
      seats: [
        { id: 'p1', breaker: true, left: false },
        { id: 'p0', breaker: true, left: false },
        { id: 'p2', breaker: true, left: false },
      ],
      setup: ['p1', 'p0', 'p2', 'p2', 'p0', 'p1'],
      index: 2,
      duel: false,
      walls: [
        '25:32',
        '29:30',
        '29:36',
        '26:33',
        '23:30',
        '37:38',
        '38:39',
        '38:45',
        '43:44',
        '45:46',
        '10:17',
        '12:13',
        '39:40',
        '17:24',
        '37:44',
        '30:31',
        '16:23',
        '36:43',
        '4:11',
        '2:9',
      ],
      pieces: [
        { id: 'p1', kind: 'circle', cell: 31 },
        { id: 'p0', kind: 'circle', cell: 9 },
        { id: 'p2', kind: 'circle', cell: 36 },
        { id: 'p2', kind: 'square', cell: 12 },
        { id: 'p0', kind: 'square', cell: 45 },
        { id: 'p1', kind: 'square', cell: 4 },
      ],
    },
    seat: 'p2',
    expect: { move: { from: 36, to: 28 }, edge: '21:28' },
  },
  {
    name: '3p seed 1300 turn 40 break',
    state: {
      seats: [
        { id: 'p1', breaker: true, left: false },
        { id: 'p0', breaker: true, left: false },
        { id: 'p2', breaker: true, left: false },
      ],
      setup: ['p1', 'p0', 'p2', 'p2', 'p0', 'p1'],
      index: 1,
      duel: false,
      walls: [
        '25:32',
        '29:30',
        '29:36',
        '26:33',
        '23:30',
        '37:38',
        '38:39',
        '38:45',
        '43:44',
        '45:46',
        '10:17',
        '12:13',
        '39:40',
        '17:24',
        '37:44',
        '30:31',
        '16:23',
        '36:43',
        '4:11',
        '2:9',
        '21:28',
        '5:12',
        '15:22',
        '19:26',
        '2:3',
        '8:15',
        '21:22',
        '9:10',
        '15:16',
        '26:27',
        '11:12',
        '1:8',
        '34:41',
        '31:32',
        '16:17',
        '27:34',
        '17:18',
        '44:45',
        '20:27',
        '32:39',
      ],
      pieces: [
        { id: 'p1', kind: 'circle', cell: 39 },
        { id: 'p0', kind: 'circle', cell: 16 },
        { id: 'p2', kind: 'circle', cell: 22 },
        { id: 'p2', kind: 'square', cell: 20 },
        { id: 'p0', kind: 'square', cell: 44 },
        { id: 'p1', kind: 'square', cell: 18 },
      ],
    },
    seat: 'p0',
    expect: { move: { from: 44, to: 43, break: '43:44' }, edge: '43:44' },
  },
];

const infos = (count: number): SeatInfo[] =>
  Array.from({ length: count }, (_, i) => ({
    name: `B${String(i)}`,
    bot: true,
    botDifficulty: 'expert',
  }));

/** A move-phase game holding the fixture's board, built over a real created state. */
function stateOf({ state }: Fixture): WallState {
  const base = engine.create({ botDifficulty: 'expert' }, 7, infos(state.seats.length), 0).state;
  const seats = state.seats.map(({ id, breaker, left }) => {
    const seat = base.seats.find((candidate) => candidate.id === id);
    if (!seat) throw new Error(`no seat ${id}`);
    return { ...seat, breaker, left };
  });
  const colour = (id: string): number => seats.find((seat) => seat.id === id)?.color ?? 0;
  return {
    ...base,
    seats,
    setup: state.setup,
    index: state.index,
    duel: state.duel,
    walls: state.walls,
    pieces: state.pieces.map((piece) => ({ ...piece, color: colour(piece.id) })),
    ...(state.survivor !== undefined && { survivor: state.survivor }),
    phase: 'move',
    moved: null,
  };
}

function search(fixture: Fixture): SearchRoot[] {
  const game = stateOf(fixture);
  const seat = game.seats.find((candidate) => candidate.id === fixture.seat);
  if (!seat) throw new Error(`no seat ${fixture.seat}`);
  return searchRoots(game, seat);
}

const at = (index: number): Fixture => {
  const fixture = GOLDEN[index];
  if (!fixture) throw new Error(`no golden ${String(index)}`);
  return fixture;
};

describe('Wall Go expert search', () => {
  it('covers two-seat boards, three-seat first boards and a break move', () => {
    const seatCounts = GOLDEN.map((fixture) => fixture.state.seats.length);
    expect(seatCounts.filter((count) => count === 2).length).toBeGreaterThanOrEqual(3);
    expect(seatCounts.filter((count) => count === 3).length).toBeGreaterThanOrEqual(3);
    expect(GOLDEN.some((fixture) => fixture.expect.move.break !== undefined)).toBe(true);
  });

  it.each(GOLDEN.map((fixture) => [fixture.name, fixture] as const))(
    'plays the lab move on %s',
    (_name, fixture) => {
      const roots = search(fixture);
      expect(roots.length).toBeGreaterThan(1);
      const [top] = roots;
      expect({ move: top?.move, edge: top?.edge }).toEqual(fixture.expect);
    },
  );

  it('ranks roots by visits, then mean value', () => {
    const roots = search(at(5));
    for (let i = 1; i < roots.length; i += 1) {
      const before = roots[i - 1];
      const after = roots[i];
      if (!before || !after) throw new Error('missing root');
      expect(
        before.visits > after.visits ||
          (before.visits === after.visits && before.mean >= after.mean),
      ).toBe(true);
    }
    expect(roots.reduce((sum, root) => sum + root.visits, 0)).toBeGreaterThan(0);
  });

  it('searches a four-seat classic table too: visited roots, break turns included, best first (T310)', () => {
    let game = engine.create(
      { variant: 'classic', botDifficulty: 'expert' },
      17,
      infos(4),
      0,
    ).state;
    // the computers place and play one round, so walls stand beside pawns and break turns exist
    for (let step = 0; game.phase !== 'move' || game.walls.length < 4; step += 1) {
      if (step > 40) throw new Error('the first round did not end');
      game = engine.advance(game, game.dueAt ?? 0).state;
    }
    expect(game.phase).toBe('move');
    const seat = game.seats[game.index];
    if (!seat) throw new Error('no seat in turn');
    const roots = searchRoots(game, seat);
    // the roots come from the tree search, not a one-turn list with every visit count at 1
    expect(roots.length).toBeGreaterThan(3);
    expect(roots.reduce((sum, root) => sum + root.visits, 0)).toBeGreaterThan(100);
    const [top] = roots;
    if (!top) throw new Error('no root');
    expect(top.visits).toBeGreaterThan(1);
    expect(roots.some((root) => root.move.break !== undefined)).toBe(true);
    expect(searchRoots(game, seat)).toEqual(roots);
    // the move the search plays is legal on the real board
    const moved = engine.act(game, Number(seat.id.slice(1)), { action: 'move', ...top.move }, 0);
    expect('reason' in moved).toBe(false);
  });

  it('is deterministic and stateless, leaving the state and its RNG unchanged', () => {
    const random = vi.spyOn(Math, 'random');
    const now = vi.spyOn(Date, 'now');
    const clock = vi.spyOn(performance, 'now');
    try {
      const game = stateOf(at(5));
      const seat = game.seats.find((candidate) => candidate.id === at(5).seat);
      if (!seat) throw new Error('no seat');
      const copy = structuredClone(game);
      const first = searchRoots(game, seat);
      const second = searchRoots(game, seat);
      search(at(0));
      const third = searchRoots(game, seat);
      expect(second).toEqual(first);
      expect(third).toEqual(first);
      expect(game).toEqual(copy);
      expect(game.rng).toEqual(copy.rng);
      expect(random).not.toHaveBeenCalled();
      expect(now).not.toHaveBeenCalled();
      expect(clock).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });
});

// A finished board's value (GAMES-14, T325): each seat holds a band of columns, a vertical wall closes the band and
// two pawns stand in it, so `advance` ends the board and `resultValues` reads the areas the game scores.
describe('Wall Go expert search: the value of a finished board', () => {
  /** `bands[i]` is the last column of seat i's band; the columns after the last band are empty. */
  function values(variant: 'classic' | undefined, bands: number[]): number[] {
    const base = engine.create(
      { ...(variant && { variant }), botDifficulty: 'expert' },
      3,
      infos(bands.length),
      0,
    ).state;
    const walls: string[] = [];
    const pieces: WallState['pieces'] = [];
    let first = 0;
    bands.forEach((last, i) => {
      const seat = base.seats[i];
      if (!seat) throw new Error('no seat');
      for (let row = 0; row < 7; row += 1) {
        if (last < 6) walls.push(`${String(row * 7 + last)}:${String(row * 7 + last + 1)}`);
      }
      for (const row of [0, 6]) {
        pieces.push({ id: seat.id, kind: 'circle', cell: row * 7 + first, color: seat.color });
      }
      first = last + 1;
    });
    const game: WallState = { ...base, walls, pieces, phase: 'move', moved: null, index: 0 };
    const p = fromState(game, playingIds(game));
    expect(advance(p, 0)).toBe(-1);
    const out = new Float64Array(4);
    resultValues(p, out);
    return Array.from(out.subarray(0, bands.length));
  }

  it('gives every tied winner of a season 2 board of three or four seats 0.5 and the rest 0', () => {
    expect(values('classic', [1, 3, 5])).toEqual([0.5, 0.5, 0.5]);
    expect(values('classic', [1, 3, 5, 6])).toEqual([0.5, 0.5, 0.5, 0]);
    expect(values('classic', [2, 5, 6])).toEqual([0.5, 0.5, 0]);
    expect(values('classic', [0, 2, 3, 5])).toEqual([0, 0.5, 0, 0.5]);
  });

  it('keeps a lone winner at 1 and a two-seat tie at 0.5 each', () => {
    expect(values('classic', [2, 4, 5])).toEqual([1, 0, 0]);
    expect(values('classic', [3, 4, 5, 6])).toEqual([1, 0, 0, 0]);
    expect(values('classic', [1, 5])).toEqual([0, 1]);
    expect(values('classic', [2, 5])).toEqual([0.5, 0.5]);
  });

  it('lets placement order settle a season 3 three-seat first board', () => {
    const order = engine.create({ botDifficulty: 'expert' }, 3, infos(3), 0).state;
    const earliest = order.seats.findIndex((seat) => seat.id === order.setup[0]);
    const expected = [0, 1, 2].map((seat) => (seat === earliest ? 1 : 0));
    expect(values(undefined, [1, 3, 5])).toEqual(expected);
  });
});
