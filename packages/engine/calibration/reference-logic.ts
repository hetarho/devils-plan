// Reference players for the two logic games, Loop Fence and Equation Tower (GAMES-20). Each one decides only from
// the view of its own seat, acts only through the moves that view offers and shares no code with the bots. Times and
// units below were fixed before the first baseline run. Ported from games/calibration/reference-logic.mjs.
//
// Loop Fence: an independent solver over the shown number clues. It propagates edge counts around each clue and
// vertex degree 0 or 2, rejects a closed partial cycle that is not the whole answer, and branches on the edge with
// the most clue pressure when propagation stalls. Processing unit: one decided edge takes 2.2 s, one branch guess
// 14 s, each drawn segment 0.7 s; the thinking total is scaled by a seeded effort of 85–115%. It buzzes after the
// last segment.
//
// Equation Tower: from the public shared tower and the shown target it lists block transfers and flips up to two
// moves deep in a seeded random order and checks every distinct tower of the target height it reaches. Processing
// unit: 0.3 s per new layout considered and 1.4 s per expression evaluated, scaled by a seeded 85–115%. It bids the
// first route it finds when that beats the standing bid, declares that route's length and builds it at 2.3 s per
// move. The seeded search order makes the declared route a random one among the shortest routes it reaches.

import type { Millis } from '../src/types.ts';
import type { Plan, Reference } from './harness.ts';
import { randomSource, type Random } from './random.ts';

const required = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new Error(`missing ${what}`);
  return value;
};

type Move = Record<string, unknown> & { type?: string; from?: unknown; to?: unknown };
interface Cell {
  text?: string | number;
  action?: Move;
}
interface Control {
  action?: Move;
  disabled?: boolean;
}
interface LogicView {
  phase?: string;
  round?: number;
  help?: string;
  dueAt?: number;
  entry?: unknown;
  boards: { columns: number; cells: Cell[] }[];
  groups: { label: string; controls: Control[] }[];
}

// ---------------------------------------------------------------- Loop Fence

interface FenceEdge extends Move {
  from: unknown;
  to: unknown;
}
interface Constraint {
  target: number;
  ids: (number | undefined)[];
}

function readFence(view: LogicView) {
  const { columns, cells } = required(view.boards[0], 'board');
  const edges: FenceEdge[] = [];
  const at = new Map<number, number>();
  const byPoint = new Map<unknown, number[]>();
  for (const [index, cell] of cells.entries()) {
    if (cell.action?.type !== 'edge') continue;
    const id = edges.length;
    const move = cell.action as FenceEdge;
    at.set(index, id);
    edges.push(move);
    for (const point of [move.from, move.to]) {
      const list = byPoint.get(point) ?? [];
      list.push(id);
      byPoint.set(point, list);
    }
  }
  const constraints: Constraint[] = cells.flatMap((cell, index) =>
    typeof cell.text === 'number' && Number.isInteger(cell.text)
      ? [
          {
            target: cell.text,
            ids: [index - columns, index + columns, index - 1, index + 1].map((side) =>
              at.get(side),
            ),
          },
        ]
      : [],
  );
  return { edges, byPoint, constraints };
}

interface FenceSolution {
  moves: FenceEdge[];
  assignments: number;
  guesses: number;
}

function solveFence(view: LogicView): FenceSolution {
  const { edges, byPoint, constraints } = readFence(view);
  const vertexEdges = [...byPoint.values()];
  let assignments = 0;
  let guesses = 0;
  const value = (values: number[], index: number): number => required(values[index], 'edge value');

  function set(values: number[], index: number, next: number): boolean {
    if (value(values, index) >= 0) return values[index] === next;
    values[index] = next;
    assignments += 1;
    return true;
  }
  function summarize(values: number[], ids: readonly (number | undefined)[]) {
    let included = 0;
    const free: number[] = [];
    for (const id of ids) {
      // A clue on the border has fewer than four edges; the missing side reads as undefined, like the legacy array.
      const current = id === undefined ? undefined : values[id];
      if (current === 1) included += 1;
      if (id !== undefined && (current ?? 0) < 0) free.push(id);
    }
    return { included, free };
  }

  // No legal loop can contain a cycle and also reach another occupied edge.
  function finishedCycle(values: number[]): boolean | null {
    const seen = new Set<number>();
    let hasCycle = false;
    let components = 0;
    for (const index of edges.keys()) {
      if (values[index] !== 1 || seen.has(index)) continue;
      components += 1;
      let cyclic = true;
      const open = [index];
      while (open.length) {
        const id = required(open.pop(), 'edge');
        if (seen.has(id)) continue;
        seen.add(id);
        const edge = required(edges[id], 'edge');
        for (const point of [edge.from, edge.to]) {
          const neighbors = required(byPoint.get(point), 'point').filter(
            (next) => values[next] === 1,
          );
          if (neighbors.length !== 2) cyclic = false;
          for (const next of neighbors) if (!seen.has(next)) open.push(next);
        }
      }
      if (cyclic) hasCycle = true;
    }
    if (!hasCycle) return null;
    return (
      components === 1 &&
      constraints.every(({ ids, target }) => summarize(values, ids).included === target)
    );
  }

  function search(input: number[]): number[] | null {
    const values = input.slice();
    let start: number;
    do {
      start = assignments;
      for (const { ids, target } of constraints) {
        const { included, free } = summarize(values, ids);
        if (included > target || included + free.length < target) return null;
        if (included === target) for (const id of free) set(values, id, 0);
        else if (included + free.length === target) for (const id of free) set(values, id, 1);
      }
      for (const ids of vertexEdges) {
        const { included, free } = summarize(values, ids);
        if (included > 2 || (included === 1 && !free.length)) return null;
        if (included === 2 || (included === 0 && free.length === 1)) {
          for (const id of free) set(values, id, 0);
        } else if (included === 1 && free.length === 1) set(values, required(free[0], 'edge'), 1);
      }
    } while (assignments !== start);

    const closed = finishedCycle(values);
    if (closed !== null) return closed ? values : null;

    const opportunity = new Map<number, { pressure: number; fraction: number }>();
    for (const { ids, target } of constraints) {
      const { included, free } = summarize(values, ids);
      for (const id of free) {
        const row = opportunity.get(id) ?? { pressure: 0, fraction: 0 };
        row.pressure += 1 / free.length;
        row.fraction += (target - included) / free.length / free.length;
        opportunity.set(id, row);
      }
    }
    for (const ids of vertexEdges) {
      const { included, free } = summarize(values, ids);
      if (included !== 1) continue;
      for (const id of free) {
        const row = opportunity.get(id) ?? { pressure: 0, fraction: 0 };
        row.pressure += 1 / free.length;
        row.fraction += 1 / free.length / free.length;
        opportunity.set(id, row);
      }
    }
    const [best, row] = [...opportunity.entries()].sort(
      ([, a], [, b]) => b.pressure - a.pressure,
    )[0] ?? [values.indexOf(-1), { pressure: 1, fraction: 0 }];
    if (best < 0) return null;
    for (const choice of row.fraction >= 0.45 * row.pressure ? [1, 0] : [0, 1]) {
      guesses += 1;
      const branch = values.slice();
      set(branch, best, choice);
      const result = search(branch);
      if (result) return result;
    }
    return null;
  }

  const result = search(edges.map(() => -1));
  if (!result) throw new Error('no public-clue solution');
  return { moves: edges.filter((_, index) => result[index] === 1), assignments, guesses };
}

// The engine's linear congruential generator draws nearly the same first number for adjacent seeds (the harness gives
// seed * 7 + 1, + 2, …), and the fence effort is a seat's first draw. The seed is scrambled first (the MurmurHash3
// finaliser) so the seats' efforts are independent.
function scrambled(seed: number): number {
  let value = seed >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  return (value ^ (value >>> 16)) >>> 0;
}

export function createFenceReference(_seat: number, seed: number): Reference {
  const random = randomSource(scrambled(seed));
  let schedule: { move: Move; at: number }[] | undefined;
  return {
    plan(raw: unknown, now: Millis): Plan | null {
      const view = raw as LogicView;
      if (view.phase !== 'draw' || !view.groups.length) return null;
      if (!schedule) {
        const { moves, assignments, guesses } = solveFence(view);
        const thinking = ((2200 * assignments + 14000 * guesses) * random.int(85, 115)) / 100;
        schedule = [...moves, { type: 'buzz' } as Move].map((move, index) => ({
          move,
          at: now + thinking + 700 * (index + 1),
        }));
      }
      const step = schedule[0];
      if (step && step.at <= now) schedule.shift();
      return step ?? null;
    },
  };
}

// ---------------------------------------------------------------- Equation Tower

type Tower = string[];
interface Transfer {
  type: 'stack';
  from: number;
  to: number;
  count: number;
  flip: boolean;
}

function towersIn({ columns, cells }: { columns: number; cells: Cell[] }): Tower[] {
  return Array.from({ length: columns }, (_, index) =>
    cells
      .slice(0, -columns)
      .filter((cell, position) => position % columns === index && cell.text !== undefined)
      .map((cell) => String(cell.text)),
  );
}

// Multiplication binds more tightly than the addition/subtraction blocks.
function totalOf(tokens: readonly string[]): number | null {
  const [first] = tokens;
  if (first === undefined || !/^\d+$/.test(first)) return null;
  let term = Number(first);
  let total = 0;
  for (const token of tokens.slice(1)) {
    const operand = Number(token.slice(1));
    if (token.startsWith('×')) term *= operand;
    else if (token.startsWith('+') || token.startsWith('−')) {
      total += term;
      term = token.startsWith('+') ? operand : -operand;
    } else return null;
  }
  return total + term;
}

function transfers(towers: readonly Tower[]): Transfer[] {
  return towers.flatMap((source, from) =>
    source.flatMap((_, depth) =>
      towers.flatMap((__, to): Transfer[] => {
        const count = depth + 1;
        return [
          ...(from !== to ? [{ type: 'stack' as const, from, to, count, flip: false }] : []),
          ...(count >= 2 ? [{ type: 'stack' as const, from, to, count, flip: true }] : []),
        ];
      }),
    ),
  );
}

function moveBlocks(towers: readonly Tower[], { from, to, count, flip }: Transfer): Tower[] {
  const next = towers.map((row) => row.slice());
  const held = required(next[from], 'tower').splice(0, count);
  if (flip) held.reverse();
  required(next[to], 'tower').unshift(...held);
  return next;
}

export interface TowerSolution {
  path: Transfer[];
  checked: number;
  evaluated: number;
}

export function solveTower(
  towers: readonly Tower[],
  target: number,
  floors: number,
  random: Random,
): TowerSolution {
  const layoutKey = (rows: readonly Tower[]): string => rows.map((row) => row.join(',')).join('|');
  const seen = new Set([layoutKey(towers)]);
  const examined = new Set<string>();
  let checked = 0;
  let frontier: { towers: Tower[]; path: Transfer[] }[] = [{ towers: [...towers], path: [] }];
  for (let depth = 1; depth <= 2; depth += 1) {
    const next: typeof frontier = [];
    for (const state of frontier) {
      for (const move of random.shuffle(transfers(state.towers))) {
        const result = moveBlocks(state.towers, move);
        const signature = layoutKey(result);
        if (seen.has(signature)) continue;
        seen.add(signature);
        checked += 1;
        const path = [...state.path, move];
        for (const tower of [
          required(result[move.to], 'tower'),
          required(result[move.from], 'tower'),
        ]) {
          if (tower.length !== floors) continue;
          const expression = tower.join(',');
          if (examined.has(expression)) continue;
          examined.add(expression);
          if (totalOf(tower) === target) return { path, checked, evaluated: examined.size };
        }
        if (depth === 1) next.push({ towers: result, path });
      }
    }
    frontier = next;
  }
  return { path: [], checked, evaluated: examined.size };
}

const control = (view: LogicView, type: string): Control | undefined =>
  view.groups
    .flatMap((group) => group.controls)
    .find((entry) => entry.action?.type === type && !entry.disabled);

const CANDIDATE_MS = 300;
const ARITHMETIC_MS = 1400;
const BUILD_MS = 2300;

export function createTowerReference(_seat: number, seed: number): Reference {
  const random = randomSource(seed);
  let round = -1;
  let route: Transfer[] = [];
  let foundAt = 0;
  let buildStart: number | undefined;
  return {
    plan(raw: unknown, now: Millis): Plan | null {
      const view = raw as LogicView;
      const target = /^목표 (-?\d+) · (\d+)층/.exec(view.help ?? '');
      if (!target) return null;
      if (round !== view.round) {
        round = required(view.round, 'round');
        const { path, checked, evaluated } = solveTower(
          towersIn(required(view.boards[0], 'board')),
          Number(target[1]),
          Number(target[2]),
          random,
        );
        route = path;
        foundAt =
          now + ((checked * CANDIDATE_MS + evaluated * ARITHMETIC_MS) * random.int(85, 115)) / 100;
        buildStart = undefined;
      }
      if (view.phase === 'bid') {
        const last = Number(/현재 (\d+)회 선언/.exec(view.help ?? '')?.[1] ?? Infinity);
        const dueAt = required(view.dueAt, 'deadline');
        const canBetter = route.length && route.length < last && foundAt < dueAt - 1000;
        const button = control(view, canBetter ? 'buzz' : 'skip');
        return button
          ? {
              at: canBetter
                ? Math.max(now, foundAt)
                : Math.min(dueAt - 500, Math.max(now, foundAt)),
              move: button.action,
            }
          : null;
      }
      if (view.phase === 'declare' && view.entry) {
        return { at: now + 0, move: { type: 'limit', limit: route.length } };
      }
      if (view.phase === 'build' && control(view, 'pass')) {
        const count = Number(
          view.groups.find((group) => group.label.endsWith('회 이동'))?.label.split(' ')[0],
        );
        buildStart ??= now;
        const move = route[count];
        return move ? { at: Math.max(now, buildStart + BUILD_MS * (count + 1)), move } : null;
      }
      return null;
    },
  };
}
