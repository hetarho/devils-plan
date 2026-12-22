import { describe, expect, it } from 'vitest';

import { cpuNow, SLOW_TIMEOUT } from '../../../test/timing.ts';
import { createRng } from '../../rng.ts';
import { countFenceSolutions, dealFence, type Clue } from './fence-puzzle.ts';

// Geometry rebuilt from the loop-fence.ts coding, apart from the module's own tables.
const code = (a: number, b: number): string =>
  a < b ? `${String(a)}.${String(b)}` : `${String(b)}.${String(a)}`;

function sidesOf(width: number, cell: number): string[] {
  const topLeft = Math.floor(cell / width) * (width + 1) + (cell % width);
  const bottomLeft = topLeft + width + 1;
  return [
    code(topLeft, topLeft + 1),
    code(topLeft, bottomLeft),
    code(topLeft + 1, bottomLeft + 1),
    code(bottomLeft, bottomLeft + 1),
  ];
}

function allEdges(width: number, height: number): string[] {
  const edges = new Set<string>();
  for (let cell = 0; cell < width * height; cell += 1)
    for (const side of sidesOf(width, cell)) edges.add(side);
  return [...edges];
}

/** One closed loop: every used point has two fences and the fences are connected. */
function singleLoop(edges: readonly string[]): boolean {
  if (edges.length < 4) return false;
  const links = new Map<string, string[]>();
  for (const edge of edges) {
    const [a, b] = edge.split('.') as [string, string];
    links.set(a, [...(links.get(a) ?? []), b]);
    links.set(b, [...(links.get(b) ?? []), a]);
  }
  if ([...links.values()].some((points) => points.length !== 2)) return false;
  const seen = new Set<string>();
  const open = [edges[0]?.split('.')[0] ?? ''];
  for (let point = open.pop(); point !== undefined; point = open.pop()) {
    if (seen.has(point)) continue;
    seen.add(point);
    open.push(...(links.get(point) ?? []));
  }
  return seen.size === links.size;
}

/** The cells inside the loop, by flood from the board's border through edges the loop leaves open. */
function insideCells(width: number, height: number, outer: ReadonlySet<string>): Set<number> {
  const outside = new Set<number>();
  const open: number[] = [];
  const reach = (cell: number, wall: string): void => {
    if (!outer.has(wall) && !outside.has(cell)) {
      outside.add(cell);
      open.push(cell);
    }
  };
  for (let cell = 0; cell < width * height; cell += 1) {
    const [top, left, right, bottom] = sidesOf(width, cell) as [string, string, string, string];
    const row = Math.floor(cell / width);
    const column = cell % width;
    if (row === 0) reach(cell, top);
    if (column === 0) reach(cell, left);
    if (column === width - 1) reach(cell, right);
    if (row === height - 1) reach(cell, bottom);
  }
  for (let cell = open.pop(); cell !== undefined; cell = open.pop()) {
    const [top, left, right, bottom] = sidesOf(width, cell) as [string, string, string, string];
    const row = Math.floor(cell / width);
    const column = cell % width;
    if (row > 0) reach(cell - width, top);
    if (column > 0) reach(cell - 1, left);
    if (column < width - 1) reach(cell + 1, right);
    if (row < height - 1) reach(cell + width, bottom);
  }
  return new Set(
    Array.from({ length: width * height }, (_, cell) => cell).filter((cell) => !outside.has(cell)),
  );
}

function connected(width: number, cells: ReadonlySet<number>): boolean {
  const [first] = cells;
  if (first === undefined) return false;
  const seen = new Set([first]);
  const open = [first];
  for (let cell = open.pop(); cell !== undefined; cell = open.pop()) {
    for (const next of [
      cell - width,
      cell + width,
      cell % width > 0 ? cell - 1 : -1,
      (cell + 1) % width > 0 ? cell + 1 : -1,
    ]) {
      if (cells.has(next) && !seen.has(next)) {
        seen.add(next);
        open.push(next);
      }
    }
  }
  return seen.size === cells.size;
}

/**
 * Sides of the region's bounding box the loop reaches in from: along that side, the depth of the first inside cell
 * rises to a strict peak between two shallower lines, so the loop dents inward and comes back out on that side.
 */
function dentedSides(width: number, cells: ReadonlySet<number>): number {
  const rows = [...cells].map((cell) => Math.floor(cell / width));
  const columns = [...cells].map((cell) => cell % width);
  const [top, bottom] = [Math.min(...rows), Math.max(...rows)];
  const [left, right] = [Math.min(...columns), Math.max(...columns)];
  const depth = (lines: number[], firstFrom: (line: number) => number): number[] =>
    lines.map(firstFrom);
  const span = (from: number, to: number): number[] =>
    Array.from({ length: to - from + 1 }, (_, index) => from + index);
  const has = (row: number, column: number): boolean => cells.has(row * width + column);
  const first = (count: number, test: (step: number) => boolean): number => {
    for (let step = 0; step < count; step += 1) if (test(step)) return step;
    return count;
  };
  const height = bottom - top + 1;
  const breadth = right - left + 1;
  const profiles = [
    depth(span(left, right), (column) => first(height, (step) => has(top + step, column))),
    depth(span(left, right), (column) => first(height, (step) => has(bottom - step, column))),
    depth(span(top, bottom), (row) => first(breadth, (step) => has(row, left + step))),
    depth(span(top, bottom), (row) => first(breadth, (step) => has(row, right - step))),
  ];
  const dented = (profile: number[]): boolean =>
    profile.some(
      (value, index) =>
        profile.slice(0, index).some((before) => before < value) &&
        profile.slice(index + 1).some((after) => after < value),
    );
  return profiles.filter(dented).length;
}

const percentile = (values: number[], share: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)] ?? 0;
};

describe('countFenceSolutions', () => {
  // Every edge subset of a small board, kept when it is one loop: the count must match a plain enumeration.
  it.each([
    [2, 2],
    [3, 2],
  ])('matches brute force on %i×%i boards', (width, height) => {
    const edges = allEdges(width, height);
    const loops: Set<string>[] = [];
    for (let mask = 1; mask < 2 ** edges.length; mask += 1) {
      const chosen = edges.filter((_, index) => (mask >> index) & 1);
      if (singleLoop(chosen)) loops.push(new Set(chosen));
    }
    const rng = createRng(11);
    for (let trial = 0; trial < 60; trial += 1) {
      const hints: Record<number, Clue> = {};
      for (let cell = 0; cell < width * height; cell += 1) {
        const roll = Math.floor(
          (rng.value = (Math.imul(rng.value, 1664525) + 1013904223) >>> 0) / 2 ** 29,
        );
        if (roll < 5) hints[cell] = { sides: sidesOf(width, cell), hint: roll % 4 };
      }
      const expected = loops.filter((loop) =>
        Object.values(hints).every(
          ({ sides, hint }) => sides.filter((side) => loop.has(side)).length === hint,
        ),
      ).length;
      expect(countFenceSolutions(width, height, hints, 1000)).toBe(expected);
      expect(countFenceSolutions(width, height, hints, 2)).toBe(Math.min(expected, 2));
    }
  });
});

describe('dealFence', () => {
  const SEEDS = 200;
  const sizes = [
    [4, 60],
    [5, 55],
    [6, 50],
    [8, 40],
    [10, 30],
  ] as const;

  it.each(sizes)(
    'deals $0×$0 boards with one solution, the dealt loop, down to $1 percent clues',
    (size, floor) => {
      const shares: number[] = [];
      let zeros = 0;
      let zeroBoards = 0;
      let dented = 0;
      const times: number[] = [];
      for (let seed = 1; seed <= SEEDS; seed += 1) {
        const started = cpuNow();
        const { outer, hints } = dealFence(size, size, floor, createRng(seed));
        times.push(cpuNow() - started);
        const loop = new Set(outer);
        if (Object.values(hints).some(({ hint }) => hint === 0)) zeroBoards += 1;
        expect(singleLoop(outer)).toBe(true);
        for (const [cell, { sides, hint }] of Object.entries(hints)) {
          expect(sides).toEqual(sidesOf(size, Number(cell)));
          expect(hint).toBe(sides.filter((side) => loop.has(side)).length);
          expect(hint).toBeLessThanOrEqual(3);
          if (hint === 0) zeros += 1;
        }
        expect(countFenceSolutions(size, size, hints, 2)).toBe(1);
        const inside = insideCells(size, size, loop);
        expect(connected(size, inside)).toBe(true);
        const boundary = new Set<string>();
        for (const cell of inside) {
          for (const side of sidesOf(size, cell)) {
            if (!boundary.delete(side)) boundary.add(side);
          }
        }
        expect(boundary).toEqual(loop);
        if (dentedSides(size, inside) >= 3) dented += 1;
        const share = (Object.keys(hints).length / (size * size)) * 100;
        expect(share).toBeGreaterThanOrEqual(floor);
        shares.push(share);
      }
      const mean = shares.reduce((sum, share) => sum + share, 0) / shares.length;
      const atFloor = shares.filter((share) => share < floor + 100 / (size * size)).length;
      console.log(
        `${String(size)}×${String(size)} floor ${String(floor)}%: clue share mean ${mean.toFixed(1)}%, ` +
          `min ${Math.min(...shares).toFixed(1)}%, max ${Math.max(...shares).toFixed(1)}%, at floor ${String(atFloor)}/${String(SEEDS)}, ` +
          `zeros ${String(zeros)} on ${String(zeroBoards)} boards, 3+ dented sides ${String(dented)}/${String(SEEDS)}, ` +
          `deal CPU time p50 ${percentile(times, 0.5).toFixed(1)} ms p95 ${percentile(times, 0.95).toFixed(1)} ms`,
      );
      if (size === 10) {
        expect(zeroBoards).toBeGreaterThan(SEEDS / 2);
        expect(dented).toBeGreaterThanOrEqual(SEEDS * 0.8);
        // The 300 ms bound is checked in the task's own measurement; this guard leaves room for a slower machine.
        expect(percentile(times, 0.95)).toBeLessThan(1000);
      }
    },
    SLOW_TIMEOUT,
  );
});
