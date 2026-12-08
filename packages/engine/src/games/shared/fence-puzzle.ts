// Loop Fence deals (GAMES-10): a winding loop around one hole-free region, with clues thinned while exactly one
// solution remains. Edges and points use the loop-fence.ts coding: point = row × (width + 1) + column, and the edge
// `a.b` lists the smaller point first.

import { int, shuffle, type RngState } from '../../rng.ts';

/** A numbered cell: the four edge codes around it and how many of them the loop uses. */
export interface Clue {
  sides: string[];
  hint: number;
}

export interface FenceDeal {
  /** The edge codes of the dealt loop, the only solution of its clues. */
  outer: string[];
  /** The clues by cell index (row × width + column). */
  hints: Record<number, Clue>;
}

/**
 * Search nodes one check may spend. A full board past it draws a new region; a clue whose removal check runs past it
 * stays. Measured over 20 10×10 seeds: 1000 nodes keep deals near 130 ms at most and stop at 36% clues on average,
 * against 34% with no limit at seconds a deal.
 */
const CHECK_BUDGET = 1000;
/** Regions drawn before a deal gives up; a board up to 10×10 needs one or two. */
const DRAW_ATTEMPTS = 50;
/** The region covers this share of the cells, drawn per deal. */
const REGION_MIN = 0.35;
const REGION_MAX = 0.6;

// ---------------------------------------------------------------------------------------------------------------------
// Grid geometry

interface Grid {
  width: number;
  height: number;
  edges: number;
  points: number;
  /** Endpoints of each edge, smaller point first. */
  from: Int32Array;
  to: Int32Array;
  /** The up to two cells beside each edge, −1 where the edge is on the border. */
  edgeCells: Int32Array;
  /** The up to four edges at each point, −1 padded. */
  pointEdges: Int32Array;
  /** The four edges of each cell: top, left, right, bottom. */
  cellEdges: Int32Array;
}

const grids = new Map<string, Grid>();

function gridOf(width: number, height: number): Grid {
  const key = `${String(width)}x${String(height)}`;
  const cached = grids.get(key);
  if (cached) return cached;
  const horizontal = (height + 1) * width;
  const edges = horizontal + height * (width + 1);
  const points = (width + 1) * (height + 1);
  const from = new Int32Array(edges);
  const to = new Int32Array(edges);
  const edgeCells = new Int32Array(edges * 2).fill(-1);
  const pointEdges = new Int32Array(points * 4).fill(-1);
  const cellEdges = new Int32Array(width * height * 4);
  const point = (row: number, column: number): number => row * (width + 1) + column;
  const addPointEdge = (p: number, edge: number): void => {
    for (let slot = p * 4; slot < p * 4 + 4; slot += 1) {
      if (pointEdges[slot] === -1) {
        pointEdges[slot] = edge;
        return;
      }
    }
  };
  for (let row = 0; row <= height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const edge = row * width + column;
      from[edge] = point(row, column);
      to[edge] = point(row, column + 1);
      edgeCells[edge * 2] = row > 0 ? (row - 1) * width + column : -1;
      edgeCells[edge * 2 + 1] = row < height ? row * width + column : -1;
    }
  }
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column <= width; column += 1) {
      const edge = horizontal + row * (width + 1) + column;
      from[edge] = point(row, column);
      to[edge] = point(row + 1, column);
      edgeCells[edge * 2] = column > 0 ? row * width + column - 1 : -1;
      edgeCells[edge * 2 + 1] = column < width ? row * width + column : -1;
    }
  }
  for (let edge = 0; edge < edges; edge += 1) {
    addPointEdge(from[edge] ?? 0, edge);
    addPointEdge(to[edge] ?? 0, edge);
  }
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const base = (row * width + column) * 4;
      cellEdges[base] = row * width + column;
      cellEdges[base + 1] = horizontal + row * (width + 1) + column;
      cellEdges[base + 2] = horizontal + row * (width + 1) + column + 1;
      cellEdges[base + 3] = (row + 1) * width + column;
    }
  }
  const grid = { width, height, edges, points, from, to, edgeCells, pointEdges, cellEdges };
  grids.set(key, grid);
  return grid;
}

const at = (values: Int32Array | Int8Array | Uint8Array, index: number): number =>
  values[index] ?? -1;

const codeOf = (grid: Grid, edge: number): string =>
  `${String(at(grid.from, edge))}.${String(at(grid.to, edge))}`;

/** The edge joining two points, or −1 when they are not neighbours. */
function edgeBetween(grid: Grid, first: number, second: number): number {
  for (let slot = first * 4; slot < first * 4 + 4; slot += 1) {
    const edge = at(grid.pointEdges, slot);
    if (edge >= 0 && (at(grid.from, edge) === second || at(grid.to, edge) === second)) return edge;
  }
  return -1;
}

// ---------------------------------------------------------------------------------------------------------------------
// Solver

const UNKNOWN = -1;

/** One search state: edge values (−1 unknown, 0 empty, 1 fence) and the open fence paths. */
interface Search {
  value: Int8Array;
  degree: Int8Array;
  /** For a point at the end of an open path, the path's other end. */
  partner: Int32Array;
  /** For a point at the end of an open path, the path's edge count. */
  length: Int32Array;
  fences: number;
  closed: boolean;
  /** Inside/outside classes of the cells and the board's outside (the last node): parent and parity to it. */
  parent: Int32Array;
  parity: Int8Array;
}

const copySearch = (state: Search): Search => ({
  value: state.value.slice(),
  degree: state.degree.slice(),
  partner: state.partner.slice(),
  length: state.length.slice(),
  fences: state.fences,
  closed: state.closed,
  parent: state.parent.slice(),
  parity: state.parity.slice(),
});

class FenceSolver {
  private readonly grid: Grid;
  private readonly clues: Int8Array;
  private readonly queue: Int32Array;
  private size = 0;

  constructor(grid: Grid, clues: Int8Array) {
    this.grid = grid;
    this.clues = clues;
    this.queue = new Int32Array(grid.edges * 8 + grid.points + clues.length);
  }

  start(): Search | null {
    const { grid } = this;
    const state: Search = {
      value: new Int8Array(grid.edges).fill(UNKNOWN),
      degree: new Int8Array(grid.points),
      partner: new Int32Array(grid.points).fill(-1),
      length: new Int32Array(grid.points),
      fences: 0,
      closed: false,
      parent: Int32Array.from({ length: this.clues.length + 1 }, (_, node) => node),
      parity: new Int8Array(this.clues.length + 1),
    };
    for (let cell = 0; cell < this.clues.length; cell += 1)
      if (at(this.clues, cell) >= 0) this.push(cell);
    return this.propagate(state) ? state : null;
  }

  private push(item: number): void {
    this.queue[this.size] = item;
    this.size += 1;
  }

  private touch(edge: number): void {
    const { grid } = this;
    const cells = this.clues.length;
    for (const cell of [at(grid.edgeCells, edge * 2), at(grid.edgeCells, edge * 2 + 1)]) {
      if (cell >= 0 && at(this.clues, cell) >= 0) this.push(cell);
    }
    this.push(cells + at(grid.from, edge));
    this.push(cells + at(grid.to, edge));
  }

  /** Sets one edge. False on a contradiction; the state is then thrown away. */
  set(state: Search, edge: number, next: 0 | 1): boolean {
    const current = at(state.value, edge);
    if (current !== UNKNOWN) return current === next;
    if (state.closed) return next === 0;
    state.value[edge] = next;
    if (!this.join(state, edge, next)) return false;
    if (next === 0) {
      this.touch(edge);
      return true;
    }
    const { grid } = this;
    const first = at(grid.from, edge);
    const second = at(grid.to, edge);
    const firstDegree = at(state.degree, first);
    const secondDegree = at(state.degree, second);
    if (firstDegree >= 2 || secondDegree >= 2) return false;
    const firstEnd = firstDegree === 0 ? first : at(state.partner, first);
    const secondEnd = secondDegree === 0 ? second : at(state.partner, second);
    const firstLength = firstDegree === 0 ? 0 : at(state.length, first);
    const secondLength = secondDegree === 0 ? 0 : at(state.length, second);
    state.fences += 1;
    state.degree[first] = firstDegree + 1;
    state.degree[second] = secondDegree + 1;
    if (firstEnd === second) {
      // The edge closes a loop: it must hold every fence, and every other edge is empty.
      if (firstLength + 1 !== state.fences) return false;
      state.closed = true;
      for (let other = 0; other < grid.edges; other += 1) {
        if (state.value[other] === UNKNOWN) state.value[other] = 0;
      }
      for (let cell = 0; cell < this.clues.length; cell += 1) {
        const clue = at(this.clues, cell);
        if (clue >= 0 && this.fencesAround(state, cell) !== clue) return false;
      }
      return true;
    }
    const joined = firstLength + secondLength + 1;
    state.partner[firstEnd] = secondEnd;
    state.partner[secondEnd] = firstEnd;
    state.length[firstEnd] = joined;
    state.length[secondEnd] = joined;
    this.touch(edge);
    this.push(this.clues.length + firstEnd);
    this.push(this.clues.length + secondEnd);
    return true;
  }

  private fencesAround(state: Search, cell: number): number {
    let fences = 0;
    for (let side = cell * 4; side < cell * 4 + 4; side += 1) {
      if (state.value[at(this.grid.cellEdges, side)] === 1) fences += 1;
    }
    return fences;
  }

  /** The node of the cell beside an edge, the board's outside where there is none. */
  private node(edge: number, side: 0 | 1): number {
    const cell = at(this.grid.edgeCells, edge * 2 + side);
    return cell < 0 ? this.clues.length : cell;
  }

  /** The class root of a node and the node's parity to it, compressing the path. */
  private find(state: Search, node: number): [number, number] {
    let root = node;
    let parity = 0;
    while (at(state.parent, root) !== root) {
      parity ^= at(state.parity, root);
      root = at(state.parent, root);
    }
    let current = node;
    let remaining = parity;
    while (current !== root) {
      const next = at(state.parent, current);
      const step = at(state.parity, current);
      state.parent[current] = root;
      state.parity[current] = remaining;
      remaining ^= step;
      current = next;
    }
    return [root, parity];
  }

  /** A fence separates inside from outside, an empty edge joins one side: false when the cells disagree. */
  private join(state: Search, edge: number, next: 0 | 1): boolean {
    const [firstRoot, firstParity] = this.find(state, this.node(edge, 0));
    const [secondRoot, secondParity] = this.find(state, this.node(edge, 1));
    if (firstRoot === secondRoot) return (firstParity ^ secondParity) === next;
    state.parent[firstRoot] = secondRoot;
    state.parity[firstRoot] = firstParity ^ secondParity ^ next;
    return true;
  }

  /** Unknown edges between cells of one class: their value follows from the classes' parity. */
  private settleClasses(state: Search): boolean {
    for (let edge = 0; edge < this.grid.edges; edge += 1) {
      if (state.value[edge] !== UNKNOWN) continue;
      const [firstRoot, firstParity] = this.find(state, this.node(edge, 0));
      const [secondRoot, secondParity] = this.find(state, this.node(edge, 1));
      if (firstRoot === secondRoot && !this.set(state, edge, (firstParity ^ secondParity) as 0 | 1))
        return false;
      if (state.closed) return true;
    }
    return true;
  }

  propagate(state: Search): boolean {
    for (;;) {
      if (!this.drain(state)) return false;
      if (state.closed) return true;
      if (!this.settleClasses(state)) return this.fail();
      if (this.size === 0) return true;
    }
  }

  private drain(state: Search): boolean {
    const { grid, clues } = this;
    const cells = clues.length;
    while (this.size > 0) {
      this.size -= 1;
      const item = at(this.queue, this.size);
      if (state.closed) continue;
      let fences = 0;
      let open = 0;
      if (item < cells) {
        const clue = at(clues, item);
        for (let side = item * 4; side < item * 4 + 4; side += 1) {
          const value = at(state.value, at(grid.cellEdges, side));
          if (value === 1) fences += 1;
          else if (value === UNKNOWN) open += 1;
        }
        if (fences > clue || fences + open < clue) return this.fail();
        if (open === 0 || (fences !== clue && fences + open !== clue)) continue;
        const fill = fences === clue ? 0 : 1;
        for (let side = item * 4; side < item * 4 + 4; side += 1) {
          const edge = at(grid.cellEdges, side);
          if (state.value[edge] === UNKNOWN && !this.set(state, edge, fill)) return this.fail();
        }
        continue;
      }
      const point = item - cells;
      fences = at(state.degree, point);
      let lastOpen = -1;
      for (let slot = point * 4; slot < point * 4 + 4; slot += 1) {
        const edge = at(grid.pointEdges, slot);
        if (edge >= 0 && state.value[edge] === UNKNOWN) {
          open += 1;
          lastOpen = edge;
        }
      }
      if (fences === 1 && open === 0) return this.fail();
      if (open === 0) continue;
      if (fences === 2 || (fences === 0 && open === 1)) {
        for (let slot = point * 4; slot < point * 4 + 4; slot += 1) {
          const edge = at(grid.pointEdges, slot);
          if (edge >= 0 && state.value[edge] === UNKNOWN && !this.set(state, edge, 0))
            return this.fail();
        }
      } else if (fences === 1 && open === 1) {
        if (!this.set(state, lastOpen, 1)) return this.fail();
      } else if (fences === 1) {
        // Closing this path early would leave other fences outside the loop.
        const partner = at(state.partner, point);
        const closing = edgeBetween(grid, point, partner);
        if (
          closing >= 0 &&
          state.value[closing] === UNKNOWN &&
          at(state.length, point) < state.fences
        ) {
          if (!this.set(state, closing, 0)) return this.fail();
        }
      }
    }
    return true;
  }

  private fail(): false {
    this.size = 0;
    return false;
  }

  /** The unknown edge to branch on: at a path end with the fewest choices, else at the tightest clue. */
  choose(state: Search): number {
    const { grid, clues } = this;
    let best = -1;
    let bestOpen = 5;
    for (let point = 0; point < grid.points; point += 1) {
      if (state.degree[point] !== 1) continue;
      let open = 0;
      let first = -1;
      for (let slot = point * 4; slot < point * 4 + 4; slot += 1) {
        const edge = at(grid.pointEdges, slot);
        if (edge >= 0 && state.value[edge] === UNKNOWN) {
          open += 1;
          if (first < 0) first = edge;
        }
      }
      if (open > 0 && open < bestOpen) {
        best = first;
        bestOpen = open;
        if (open === 2) return best;
      }
    }
    if (best >= 0) return best;
    let bestScore = -1;
    for (let cell = 0; cell < clues.length; cell += 1) {
      const clue = at(clues, cell);
      if (clue <= 0) continue;
      let fences = 0;
      let open = 0;
      let first = -1;
      for (let side = cell * 4; side < cell * 4 + 4; side += 1) {
        const edge = at(grid.cellEdges, side);
        const value = at(state.value, edge);
        if (value === 1) fences += 1;
        else if (value === UNKNOWN) {
          open += 1;
          if (first < 0) first = edge;
        }
      }
      if (open === 0 || fences >= clue) continue;
      const score = (clue - fences) / open;
      if (score > bestScore) {
        bestScore = score;
        best = first;
      }
    }
    if (best >= 0) return best;
    return state.value.indexOf(UNKNOWN);
  }
}

interface Count {
  solutions: number;
  /** True when the search ran out of budget before it could finish counting. */
  exhausted: boolean;
}

function countSolutions(grid: Grid, clues: Int8Array, cap: number, budget: number): Count {
  const solver = new FenceSolver(grid, clues);
  const result: Count = { solutions: 0, exhausted: false };
  let nodes = 0;
  const walk = (state: Search): void => {
    if (state.closed) {
      result.solutions += 1;
      return;
    }
    const edge = solver.choose(state);
    if (edge < 0) return;
    for (const next of [1, 0] as const) {
      if (result.solutions >= cap || result.exhausted) return;
      nodes += 1;
      if (nodes > budget) {
        result.exhausted = true;
        return;
      }
      const branch = copySearch(state);
      if (solver.set(branch, edge, next) && solver.propagate(branch)) walk(branch);
    }
  };
  const start = solver.start();
  if (start) walk(start);
  return result;
}

function clueArray(width: number, height: number, hints: Record<number, Clue>): Int8Array {
  const clues = new Int8Array(width * height).fill(-1);
  for (const [cell, clue] of Object.entries(hints)) clues[Number(cell)] = clue.hint;
  return clues;
}

/**
 * Counts the loops that satisfy the clues, stopping at `cap`. A count that runs past `budget` search nodes stops
 * and reports `cap`, so a caller never mistakes an unfinished count for a unique one.
 */
export function countFenceSolutions(
  width: number,
  height: number,
  hints: Record<number, Clue>,
  cap: number,
  budget = Number.POSITIVE_INFINITY,
): number {
  const { solutions, exhausted } = countSolutions(
    gridOf(width, height),
    clueArray(width, height, hints),
    cap,
    budget,
  );
  return exhausted ? cap : solutions;
}

// ---------------------------------------------------------------------------------------------------------------------
// Region and deal

/** No 2×2 block of cells inside and outside in a checkerboard, which would make the outline touch itself. */
function pinched(inside: Uint8Array, width: number, height: number, cell: number): boolean {
  const row = Math.floor(cell / width);
  const column = cell % width;
  for (let top = row - 1; top <= row; top += 1) {
    for (let left = column - 1; left <= column; left += 1) {
      if (top < 0 || left < 0 || top + 1 >= height || left + 1 >= width) continue;
      const a = at(inside, top * width + left);
      const b = at(inside, top * width + left + 1);
      const c = at(inside, (top + 1) * width + left);
      const d = at(inside, (top + 1) * width + left + 1);
      if (a === d && b === c && a !== b) return true;
    }
  }
  return false;
}

/** Every outside cell reaches the board's border through outside cells. */
function outsideOpen(inside: Uint8Array, width: number, height: number): boolean {
  const seen = new Uint8Array(inside.length);
  const open: number[] = [];
  let outside = 0;
  for (let cell = 0; cell < inside.length; cell += 1) {
    if (inside[cell]) continue;
    outside += 1;
    const row = Math.floor(cell / width);
    const column = cell % width;
    if (row === 0 || column === 0 || row === height - 1 || column === width - 1) {
      seen[cell] = 1;
      open.push(cell);
    }
  }
  let reached = 0;
  for (let cell = open.pop(); cell !== undefined; cell = open.pop()) {
    reached += 1;
    for (const next of neighbours(cell, width, height)) {
      if (!inside[next] && !seen[next]) {
        seen[next] = 1;
        open.push(next);
      }
    }
  }
  return reached === outside;
}

function neighbours(cell: number, width: number, height: number): number[] {
  const row = Math.floor(cell / width);
  const column = cell % width;
  const result: number[] = [];
  if (row > 0) result.push(cell - width);
  if (column > 0) result.push(cell - 1);
  if (column < width - 1) result.push(cell + 1);
  if (row < height - 1) result.push(cell + width);
  return result;
}

/**
 * Grows a hole-free polyomino from a random cell. Candidates touching the region on one side only are favoured,
 * so the region sends out arms and the outline winds. Null when growth stalls short of the size drawn.
 */
function growRegion(width: number, height: number, rng: RngState): Uint8Array | null {
  const cells = width * height;
  const target = int(rng, Math.ceil(cells * REGION_MIN), Math.floor(cells * REGION_MAX));
  const inside = new Uint8Array(cells);
  inside[int(rng, 0, cells - 1)] = 1;
  for (let size = 1; size < target; size += 1) {
    const weighted: number[] = [];
    for (let cell = 0; cell < cells; cell += 1) {
      if (inside[cell]) continue;
      const touching = neighbours(cell, width, height).filter((next) => inside[next]).length;
      // One touching side makes a new arm (weight 6); two fill a corner (1); three or four close a notch (never).
      const weight = touching === 1 ? 6 : touching === 2 ? 1 : 0;
      for (let copy = 0; copy < weight; copy += 1) weighted.push(cell);
    }
    let grown = false;
    while (weighted.length > 0) {
      const index = int(rng, 0, weighted.length - 1);
      const cell = weighted[index] ?? -1;
      inside[cell] = 1;
      if (!pinched(inside, width, height, cell) && outsideOpen(inside, width, height)) {
        grown = true;
        break;
      }
      inside[cell] = 0;
      for (let other = weighted.length - 1; other >= 0; other -= 1)
        if (weighted[other] === cell) weighted.splice(other, 1);
    }
    if (!grown) return null;
  }
  return inside;
}

/** The fence edges of a region: the edges with the region on exactly one side. */
function outline(grid: Grid, inside: Uint8Array): Int8Array {
  const fence = new Int8Array(grid.edges);
  for (let edge = 0; edge < grid.edges; edge += 1) {
    const a = at(grid.edgeCells, edge * 2);
    const b = at(grid.edgeCells, edge * 2 + 1);
    const inA = a >= 0 && inside[a] === 1;
    const inB = b >= 0 && inside[b] === 1;
    fence[edge] = inA === inB ? 0 : 1;
  }
  return fence;
}

/**
 * Whether a clue of a board with one solution can go while the solution stays the only one. Every solution without
 * the clue has some count around its cell; the dealt one has the clue's count, so the board stays unique exactly when
 * no loop fits any other count there. Each other count is usually refuted by propagation alone.
 */
function removable(grid: Grid, clues: Int8Array, cell: number): boolean {
  const clue = at(clues, cell);
  let result = true;
  for (let other = 0; other <= 4 && result; other += 1) {
    if (other === clue) continue;
    clues[cell] = other;
    const { solutions, exhausted } = countSolutions(grid, clues, 1, CHECK_BUDGET);
    result = !exhausted && solutions === 0;
  }
  clues[cell] = clue;
  return result;
}

/**
 * Deals one Loop Fence board: a winding loop around a hole-free region and its clues, thinned in seeded order while
 * the loop stays the only solution, down to `clueFloor` percent of the cells or until no clue can go.
 */
export function dealFence(
  width: number,
  height: number,
  clueFloor: number,
  rng: RngState,
): FenceDeal {
  const grid = gridOf(width, height);
  const cells = width * height;
  const floor = Math.ceil((cells * clueFloor) / 100);
  for (let attempt = 0; attempt < DRAW_ATTEMPTS; attempt += 1) {
    const inside = growRegion(width, height, rng);
    if (!inside) continue;
    const fence = outline(grid, inside);
    const clues = new Int8Array(cells);
    for (let cell = 0; cell < cells; cell += 1) {
      let count = 0;
      for (let side = cell * 4; side < cell * 4 + 4; side += 1)
        count += at(fence, at(grid.cellEdges, side));
      clues[cell] = count;
    }
    const full = countSolutions(grid, clues, 2, CHECK_BUDGET);
    if (full.exhausted || full.solutions !== 1) continue;
    let kept = cells;
    for (const cell of shuffle(
      rng,
      Array.from({ length: cells }, (_, index) => index),
    )) {
      if (kept <= floor) break;
      if (removable(grid, clues, cell)) {
        clues[cell] = -1;
        kept -= 1;
      }
    }
    const outer: string[] = [];
    for (let edge = 0; edge < grid.edges; edge += 1)
      if (fence[edge] === 1) outer.push(codeOf(grid, edge));
    const hints: Record<number, Clue> = {};
    for (let cell = 0; cell < cells; cell += 1) {
      const hint = at(clues, cell);
      if (hint < 0) continue;
      const sides: string[] = [];
      for (let side = cell * 4; side < cell * 4 + 4; side += 1)
        sides.push(codeOf(grid, at(grid.cellEdges, side)));
      hints[cell] = { sides, hint };
    }
    return { outer, hints };
  }
  throw new Error(
    `no unique ${String(width)}×${String(height)} fence within ${String(DRAW_ATTEMPTS)} regions`,
  );
}
