import { describe, expect, it } from 'vitest';
import engine, { type TowerState } from '../../src/games/equation-tower.ts';
import { GAME_LEVEL_IDS, levelValues } from '../../src/levels.ts';
import type { SeatInfo } from '../../src/types.ts';
import { cpuNow, SLOW_TIMEOUT } from '../timing.ts';

// GAMES-10 / T216: at every step a goal's true shortest route lies in the step's range of moves. The check below
// shares no code with the generator: its own move list, its own evaluator and an iterative-deepening search without a
// frontier cap. Only depths up to the range's minimum minus one are searched; the generator's route bounds the rest.
const SEEDS = 300;
const seats: SeatInfo[] = [
  { name: 'a', bot: true, botDifficulty: 'expert' },
  { name: 'b', bot: true, botDifficulty: 'expert' },
];

type Tower = string[][];

/** × binds tighter than + and −; a stack reads top to bottom, its first block a plain number. */
function valueOf(stack: readonly string[]): number | null {
  const first = stack[0];
  if (first === undefined || !/^\d+$/.test(first)) return null;
  const terms: number[] = [Number(first)];
  for (const block of stack.slice(1)) {
    const sign = block[0];
    const n = Number(block.slice(1));
    if (sign === '×') terms[terms.length - 1] = (terms.at(-1) ?? 0) * n;
    else if (sign === '+') terms.push(n);
    else if (sign === '−') terms.push(-n);
    else return null;
  }
  return terms.reduce((a, b) => a + b, 0);
}

const reaches = (tower: Tower, value: number, floors: number): boolean =>
  tower.some((stack) => stack.length === floors && valueOf(stack) === value);

function* neighbours(tower: Tower): Generator<Tower> {
  for (const [from, stack] of tower.entries()) {
    for (let count = 1; count <= stack.length; count += 1) {
      for (let to = 0; to < tower.length; to += 1) {
        for (const flip of [false, true]) {
          if ((flip && count < 2) || (!flip && to === from)) continue;
          const next = tower.map((row) => row.slice());
          const held = (next[from] ?? []).splice(0, count);
          if (flip) held.reverse();
          (next[to] ?? []).unshift(...held);
          yield next;
        }
      }
    }
  }
}

/** True when the goal is reached by at most `moves` moves, by depth-limited search with no memory of seen towers. */
function withinMoves(tower: Tower, value: number, floors: number, moves: number): boolean {
  if (reaches(tower, value, floors)) return true;
  if (moves === 0) return false;
  for (const next of neighbours(tower))
    if (withinMoves(next, value, floors, moves - 1)) return true;
  return false;
}

function check(state: TowerState, step: string, low: number, high: number): void {
  const aim = state.aim;
  if (!aim) throw new Error('no goal');
  // The drawn route is a legal way there in at most `high` moves, so the shortest is at most `high`.
  expect(aim.route.length, `step ${step} route`).toBeLessThanOrEqual(high);
  let tower: Tower = state.stacks.map((row) => row.slice());
  for (const move of aim.route) {
    const held = (tower[move.from] ?? []).slice(0, move.count);
    expect(held.length).toBe(move.count);
    const next = tower.map((row) => row.slice());
    (next[move.from] ?? []).splice(0, move.count);
    if (move.flip) held.reverse();
    (next[move.to] ?? []).unshift(...held);
    tower = next;
  }
  expect(reaches(tower, aim.value, aim.floors)).toBe(true);
  // No route shorter than the range's minimum exists, from the tower as it stands.
  expect(
    withinMoves(state.stacks, aim.value, aim.floors, low - 1),
    `step ${step} shorter route`,
  ).toBe(false);
}

function bounds(step: string): [number, number] {
  const depth = levelValues('equation-tower', step).depth as number | readonly [number, number];
  return typeof depth === 'number' ? [depth, depth] : [depth[0], depth[1]];
}

describe('equation-tower step goals', () => {
  it('holds the ranges of GAMES-10 in its level row', () => {
    expect(GAME_LEVEL_IDS.map((step) => levelValues('equation-tower', step).depth)).toEqual([
      1,
      [1, 2],
      [2, 3],
      [3, 4],
      [3, 6],
    ]);
  });

  it.each(GAME_LEVEL_IDS.map((step) => [step] as const))(
    'draws goals with the shortest route in range at step %s over 300 seeds, towers carried between rounds',
    (step) => {
      const [low, high] = bounds(step);
      const times: number[] = [];
      for (let seed = 1; seed <= SEEDS; seed += 1) {
        const begin = cpuNow();
        let state = engine.create(
          { difficulty: step, botDifficulty: 'expert' },
          seed,
          seats,
          0,
        ).state;
        times.push(cpuNow() - begin);
        check(state, step, low, high);
        // Play the bots on to the next round: its goal is drawn from the tower they built.
        const first = state.round;
        let now = 0;
        for (
          let guard = 0;
          guard < 2000 && state.round === first && state.phase !== 'finished';
          guard += 1
        ) {
          const advanced = engine.advance(state, now);
          state = advanced.state;
          if (advanced.deadline === null) break;
          now = advanced.deadline;
        }
        if (state.round !== first && state.phase !== 'finished') check(state, step, low, high);
      }
      if (step === '5') {
        times.sort((a, b) => a - b);
        const p95 = times[Math.ceil(times.length * 0.95) - 1] ?? Infinity;
        console.log(
          `step 5 goal draw CPU time p95 ${p95.toFixed(1)} ms, median ${(times[times.length >> 1] ?? 0).toFixed(1)} ms`,
        );
        expect(p95).toBeLessThan(200);
      }
    },
    SLOW_TIMEOUT,
  );
});
