import { describe, expect, it, vi } from 'vitest';
import engine, { type FenceState } from '../../src/games/loop-fence.ts';
import type * as FencePuzzle from '../../src/games/loop-fence/fence-puzzle.ts';
import { GAME_LEVEL_IDS, levelValues } from '../../src/levels.ts';
import { BOT_LEVEL_IDS, type BotLevel } from '../../src/bots.ts';
import { isRejection, type SeatInfo } from '../../src/types.ts';
import { SLOW_TIMEOUT } from '../timing.ts';
import { defined } from './replay.ts';

// A deal depends only on the board size, the clue floor and the RNG state, never on the bot level, and a
// 10×10 deal takes about half a second. The bot timing tests below deal the same boards for every level,
// so each deal is made once and replayed: the same board, and the RNG left where the deal left it.
vi.mock('../../src/games/loop-fence/fence-puzzle.ts', async (importOriginal) => {
  const original = await importOriginal<typeof FencePuzzle>();
  const deals = new Map<string, { deal: FencePuzzle.FenceDeal; rng: number }>();
  const dealFence: typeof original.dealFence = (width, height, clueFloor, rng) => {
    const key = [width, height, clueFloor, rng.value].join(',');
    const known = deals.get(key) ?? {
      deal: original.dealFence(width, height, clueFloor, rng),
      rng: rng.value,
    };
    deals.set(key, known);
    rng.value = known.rng;
    return structuredClone(known.deal);
  };
  return { ...original, dealFence };
});

const SEEDS = 50;
const SIZES = [4, 5, 6, 8, 10];
const FLOORS = [60, 55, 50, 40, 30];

const people = (count: number): SeatInfo[] =>
  Array.from({ length: count }, (_, index) => ({ name: `p${String(index)}`, bot: false }));

const deal = (level: string, seed: number, seats: SeatInfo[] = people(2)): FenceState =>
  engine.create({ difficulty: level, botDifficulty: 'normal' }, seed, seats, 0).state;

const apply = (state: FenceState, action: unknown): FenceState => {
  const outcome = engine.act(state, 0, action, 0);
  if (isRejection(outcome)) throw new Error(outcome.reason);
  return outcome.state;
};

const drawn = (state: FenceState, edges: readonly string[]): FenceState =>
  edges.reduce((next, code) => {
    const [from, to] = code.split('.').map(Number);
    return apply(next, { type: 'edge', from, to });
  }, state);

/** The time a lone computer seat presses the buzzer, in ms; the human seat does nothing. */
function finishTime(level: string, botLevel: BotLevel, seed: number): number {
  const seats: SeatInfo[] = [
    { name: 'human', bot: false },
    { name: 'bot', bot: true, botDifficulty: botLevel },
  ];
  const options = { difficulty: level, botDifficulty: botLevel };
  let state = engine.create(options, seed, seats, 0).state;
  let now = 0;
  for (let guard = 0; guard < 5000 && state.phase === 'work'; guard += 1) {
    const step = engine.advance(state, now);
    state = step.state;
    if (step.deadline === null) break;
    now = step.deadline;
  }
  expect(state.order).toEqual(['p1']);
  return now;
}

const mean = (values: number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

describe('loop-fence steps', () => {
  it('reads the size, the clue floor and the race cap from the level table', () => {
    const column = (key: string) =>
      GAME_LEVEL_IDS.map((level) => levelValues('loop-fence', level)[key]);
    expect(column('width')).toEqual(SIZES);
    expect(column('height')).toEqual(SIZES);
    expect(column('clues')).toEqual(FLOORS);
    expect(column('limit')).toEqual([15, 15, 15, 30, 60]);
  });

  it.each(GAME_LEVEL_IDS.map((level, index) => [level, index] as const))(
    'step %s deals its size and keeps the clue share between the floor and the full board',
    (level, index) => {
      const size = defined(SIZES[index]);
      for (let seed = 1; seed <= 5; seed += 1) {
        const game = deal(level, seed);
        expect([game.width, game.height]).toEqual([size, size]);
        const share = (Object.keys(game.hints).length / (size * size)) * 100;
        expect(share).toBeGreaterThanOrEqual(defined(FLOORS[index]) - 1e-9);
        expect(share).toBeLessThan(100);
      }
    },
    // Five real deals: at 10×10 about 3 s in all, past the 5 s default in a full suite.
    SLOW_TIMEOUT,
  );

  it('deals a 10×10 board with zeros among its clues to a 4-seat room at step 5, and judges it', () => {
    const seats = [...people(1), ...[1, 2, 3].map((n) => ({ name: `b${String(n)}`, bot: true }))];
    const game = deal('5', 20261207, seats);
    expect([game.width, game.height, game.players]).toEqual([10, 10, game.players]);
    expect(game.players).toHaveLength(4);
    expect(Object.values(game.hints).some(({ hint }) => hint === 0)).toBe(true);

    // The dealt loop is accepted.
    const solved = apply(drawn(game, game.outer), { type: 'buzz' });
    expect(solved.order).toContain('p0');

    // A loop that differs by one cell breaks a clue, so the judge refuses it: the dealt loop is the only solution.
    const sidesOf = (cell: number): string[] => {
      const topLeft = Math.floor(cell / 10) * 11 + (cell % 10);
      const bottomLeft = topLeft + 11;
      return [
        `${String(topLeft)}.${String(topLeft + 1)}`,
        `${String(topLeft)}.${String(bottomLeft)}`,
        `${String(topLeft + 1)}.${String(bottomLeft + 1)}`,
        `${String(bottomLeft)}.${String(bottomLeft + 1)}`,
      ];
    };
    const degrees = (edges: string[]): number[] => {
      const count = new Map<number, number>();
      for (const code of edges) {
        for (const point of code.split('.').map(Number))
          count.set(point, (count.get(point) ?? 0) + 1);
      }
      return [...count.values()];
    };
    let tried = 0;
    for (let cell = 0; cell < 100 && tried < 5; cell += 1) {
      const flipped = new Set(game.outer);
      for (const code of sidesOf(cell)) {
        if (!flipped.delete(code)) flipped.add(code);
      }
      const edges = [...flipped];
      if (edges.length < 4 || degrees(edges).some((degree) => degree !== 2)) continue;
      tried += 1;
      const wrong = apply(drawn(game, edges), { type: 'buzz' });
      expect(wrong.order).toEqual([]);
      expect(wrong.phase).toBe('work');
    }
    expect(tried).toBeGreaterThan(0);
  });

  it(`a bot's mean finish time does not fall from step 1 to step 5 (${String(SEEDS)} seeds a step)`, () => {
    const means = GAME_LEVEL_IDS.map((level) =>
      mean(Array.from({ length: SEEDS }, (_, seed) => finishTime(level, 'normal', seed + 1))),
    );
    for (let step = 1; step < means.length; step += 1) {
      expect(defined(means[step])).toBeGreaterThanOrEqual(defined(means[step - 1]));
    }
  }, 120_000);

  it.each(['3', '5'])(
    'at step %s the bot levels finish in order beginner ≥ easy ≥ normal ≥ hard ≥ expert',
    (level) => {
      const means = BOT_LEVEL_IDS.map((botLevel) =>
        mean(Array.from({ length: SEEDS }, (_, seed) => finishTime(level, botLevel, seed + 1))),
      );
      for (let index = 1; index < means.length; index += 1) {
        expect(defined(means[index - 1])).toBeGreaterThanOrEqual(defined(means[index]));
      }
    },
    120_000,
  );
});
