import { describe, expect, it } from 'vitest';
import engine, { coloursOf, dealFixed, type LinkState } from '../../src/games/color-path.ts';
import { GAME_LEVEL_IDS, levelValues, type GameLevel } from '../../src/levels.ts';
import { createRng } from '../../src/rng.ts';
import { isRejection, type SeatInfo } from '../../src/types.ts';
import { cpuNow } from '../timing.ts';

// GAMES-10: Color Link plays a 5×5, 6×6 or 7×7 board with routes of 4, 5 or 6 cells or more by step (T222).
const NOW = 1796601600000;
const SIZES = [5, 5, 6, 6, 7];
const REACHES = [4, 5, 5, 6, 6];
const steps = GAME_LEVEL_IDS.map((level, index) => [level, SIZES[index], REACHES[index]] as const);

const humans: SeatInfo[] = [
  { name: 'seat0', bot: false },
  { name: 'seat1', bot: false },
];
const withBot: SeatInfo[] = [
  { name: 'seat0', bot: false },
  { name: 'seat1', bot: true, botDifficulty: 'expert' },
];

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

// A board where seat 0 is about to place or challenge after seat 1 set the given colours' ends; no other piece stands.
function board(
  level: GameLevel,
  ends: Record<number, number[]>,
  seats: SeatInfo[] = humans,
): LinkState {
  const state = plain(engine.create({ difficulty: level }, 7, seats, NOW).state);
  for (const pair of state.pairs) pair.ends = [];
  for (const [color, cells] of Object.entries(ends)) {
    (state.pairs[Number(color)] ?? { ends: [] }).ends = cells;
  }
  state.phase = 'place';
  state.active = 0;
  state.lastPlayer = 1;
  state.needed = 2;
  state.used = [];
  return state;
}

const act = (state: LinkState, seat: number, action: unknown) => {
  const outcome = engine.act(plain(state), seat, action, NOW);
  if (isRejection(outcome)) return outcome.reason;
  return outcome.state;
};
const must = (value: LinkState | string): LinkState => {
  if (typeof value === 'string') throw new Error(value);
  return value;
};

// The computer's own turn: the engine wakes it before the phase's time limit, which would end the round instead.
function botTurn(state: LinkState): LinkState {
  const outcome = engine.act(plain(state), 0, { type: 'challenge' }, NOW);
  if (isRejection(outcome)) throw new Error(outcome.reason);
  const { deadline } = outcome;
  expect(deadline).not.toBeNull();
  expect(deadline).toBeLessThan(outcome.state.dueAt ?? Infinity);
  return engine.advance(outcome.state, deadline ?? NOW).state;
}

describe('color-path steps', () => {
  it('reads the board side, the route length and the colours from the level table', () => {
    for (const [level, size, reach] of steps) {
      expect(levelValues('color-path', level)).toEqual({
        size,
        reach,
        colours: coloursOf(size ?? 0),
      });
      const state = engine.create({ difficulty: level }, 1, humans, NOW).state;
      expect([state.size, state.reach, state.colours]).toEqual([size, reach, coloursOf(size ?? 0)]);
      // The colours offered, the black X and the white Y.
      expect(state.pairs).toHaveLength(state.colours + 2);
      const view = engine.view(state, 0) as { boards: { columns: number; cells: unknown[] }[] };
      expect(view.boards[0]?.columns).toBe(size);
      expect(view.boards[0]?.cells).toHaveLength((size ?? 0) ** 2);
    }
  });

  it('offers fewer colours on a smaller board, never more than the fourteen lettered ones', () => {
    expect(SIZES.map(coloursOf)).toEqual([10, 10, 12, 12, 14]);
  });

  it.each(steps)(
    'step %s: an impossible declaration on a board whose rim pairs cross wins',
    (level) => {
      // A, B, A, B along the top row cannot be joined without crossing.
      const crossed = { 0: [0, 2], 1: [1, 3] };
      const declared = must(act(board(level, crossed), 0, { type: 'challenge' }));
      expect(declared.phase).toBe('proof');
      // A seat that gives the proof up hands the round to the challenger.
      const conceded = must(act(declared, 1, { type: 'concede' }));
      expect(conceded.seats.map((seat) => seat.score)).toEqual([1, 0]);
      // A computer prover cannot find routes either, so the challenger wins as well.
      expect(botTurn(board(level, crossed, withBot)).seats.map((seat) => seat.score)).toEqual([
        1, 0,
      ]);
    },
  );

  it.each(steps)('step %s: a valid proof is accepted', (level, _size, reach) => {
    // The top row from cell 0 to cell reach - 1 is exactly the shortest route.
    const reachEnd = (reach ?? 0) - 1;
    let state = must(act(board(level, { 0: [0, reachEnd] }), 0, { type: 'challenge' }));
    state = must(act(state, 1, { type: 'trace-color', color: 0 }));
    for (let cell = 1; cell <= reachEnd; cell += 1) {
      state = must(act(state, 1, { type: 'trace', cell }));
    }
    expect(state.seats.map((seat) => seat.score)).toEqual([0, 1]);
    // A computer prover finds a route of its own.
    const proved = botTurn(board(level, { 0: [0, reachEnd] }, withBot));
    expect(proved.seats.map((seat) => seat.score)).toEqual([0, 1]);
  });

  it.each(steps)('step %s: a route one cell too short is refused', (level, _size, reach) => {
    // One cell nearer than the shortest route: the straight row holds only reach - 1 cells.
    const shortEnd = (reach ?? 0) - 2;
    let state = must(act(board(level, { 0: [0, shortEnd] }), 0, { type: 'challenge' }));
    state = must(act(state, 1, { type: 'trace-color', color: 0 }));
    for (let cell = 1; cell < shortEnd; cell += 1) {
      state = must(act(state, 1, { type: 'trace', cell }));
    }
    expect(typeof act(state, 1, { type: 'trace', cell: shortEnd })).toBe('string');
    // A lone piece cannot end its route before the shortest length either.
    let lone = must(act(board(level, { 0: [0] }), 0, { type: 'challenge' }));
    lone = must(act(lone, 1, { type: 'trace-color', color: 0 }));
    for (let cell = 1; cell < (reach ?? 0) - 1; cell += 1) {
      lone = must(act(lone, 1, { type: 'trace', cell }));
    }
    expect(typeof act(lone, 1, { type: 'end-trace' })).toBe('string');
    // The step after that ends the route at the shortest length and proves the colour.
    lone = must(act(lone, 1, { type: 'trace', cell: (reach ?? 0) - 1 }));
    expect(must(act(lone, 1, { type: 'end-trace' })).seats.map((seat) => seat.score)).toEqual([
      0, 1,
    ]);
  });

  it.each(steps)(
    'step %s: newBoard deals within its 60 tries over 200 seeds',
    (level, size, reach) => {
      for (let seed = 1; seed <= 200; seed += 1) {
        const dealt = dealFixed({ size: size ?? 0, reach: reach ?? 0 }, createRng(seed), 2, []);
        expect(dealt, `seed ${String(seed)}`).toBeDefined();
        expect(dealt).toHaveLength(2);
      }
      // The match itself leaves no round without the fixed pairs its preset names.
      for (let seed = 1; seed <= 20; seed += 1) {
        const state = engine.create({ difficulty: level }, seed, humans, NOW).state;
        const fixed = state.pairs.filter((pair) => pair.fixed && pair.ends.length === 2);
        expect(fixed).toHaveLength(state.presets[0] ?? 0);
      }
    },
  );

  it.each(steps)('step %s: a computer takes under 500 ms at the 95th percentile', (level) => {
    const times: number[] = [];
    for (const botDifficulty of ['normal', 'expert'] as const) {
      for (let seed = 1; seed <= 3; seed += 1) {
        const seats: SeatInfo[] = [
          { name: 'a', bot: true, botDifficulty },
          { name: 'b', bot: true, botDifficulty },
        ];
        let { state, deadline } = engine.create(
          { difficulty: level, botDifficulty },
          seed,
          seats,
          NOW,
        );
        let now = NOW;
        for (
          let turn = 0;
          turn < 600 && deadline !== null && state.phase !== 'finished';
          turn += 1
        ) {
          now = Math.max(now, deadline);
          const before = JSON.stringify([state.pairs, state.paths, state.phase]);
          const started = cpuNow();
          const next = engine.advance(state, now);
          const took = cpuNow() - started;
          if (JSON.stringify([next.state.pairs, next.state.paths, next.state.phase]) !== before) {
            times.push(took);
          }
          ({ state, deadline } = next);
        }
      }
    }
    times.sort((a, b) => a - b);
    expect(times.length).toBeGreaterThan(20);
    expect(times[Math.floor(times.length * 0.95)] ?? Infinity).toBeLessThan(500);
  });
});
