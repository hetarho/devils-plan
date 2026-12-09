// Fast Wall Go rules for search and playouts: one board (the three-seat first board, or a one-on-one board).
// It mirrors packages/engine/src/games/boundary.ts rule for rule, and core.check.ts proves that against the engine
// on random games. The engine stays the referee of every measured match; this file only lets a strategy think fast.
//
// Cells are 0..48 (cell = y * 7 + x; x left to right, y top to bottom). Directions are the engine's: 0 east, 1 south,
// 2 west, 3 north. A wall sits on an edge between two cells: edge id = a for the east side of cell a, 49 + a for
// its south side. Seats here are positions 0..seats-1 in turn order among the seats still playing on this board.

export const SIZE = 7;
export const TOTAL = 49;
export const EDGES = 98;
export const SQUARE = 0;
export const CIRCLE = 1;
export const SETUP = 0;
export const MOVE = 1;
export const DONE = 2;

const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

/** NEIGHBOR[cell * 4 + direction] is the cell on that side, or -1 off the board. */
export const NEIGHBOR = new Int8Array(TOTAL * 4);
/** EDGE[cell * 4 + direction] is the edge id on that side, or -1 on the board's rim. */
export const EDGE = new Int8Array(TOTAL * 4);
/** The two cells an edge separates. */
export const EDGE_A = new Int8Array(EDGES).fill(-1);
export const EDGE_B = new Int8Array(EDGES).fill(-1);

for (let cell = 0; cell < TOTAL; cell += 1) {
  for (let d = 0; d < 4; d += 1) {
    const x = (cell % SIZE) + (DX[d] as number);
    const y = Math.floor(cell / SIZE) + (DY[d] as number);
    const other = x < 0 || y < 0 || x >= SIZE || y >= SIZE ? -1 : y * SIZE + x;
    NEIGHBOR[cell * 4 + d] = other;
    if (other < 0) {
      EDGE[cell * 4 + d] = -1;
      continue;
    }
    const low = Math.min(cell, other);
    const id = Math.abs(cell - other) === 1 ? low : TOTAL + low;
    EDGE[cell * 4 + d] = id;
    EDGE_A[id] = low;
    EDGE_B[id] = Math.max(cell, other);
  }
}

export const edgeBetween = (a: number, b: number): number => {
  const low = Math.min(a, b);
  return Math.abs(a - b) === 1 ? low : TOTAL + low;
};
export const cellName = (cell: number): string =>
  `${'abcdefg'[cell % SIZE] ?? '?'}${String(Math.floor(cell / SIZE) + 1)}`;
export const edgeName = (edge: number): string =>
  `${cellName(EDGE_A[edge] as number)}|${cellName(EDGE_B[edge] as number)}`;

export interface Move {
  from: number;
  to: number;
  /** The wall this move breaks, or -1. */
  brk: number;
}

/** One decision: a placement in setup, or a move together with the wall built after it. */
export interface Turn {
  /** Setup: the cell and kind placed. */
  place?: number;
  kind?: number;
  /** Move turn. */
  from?: number;
  to?: number;
  brk?: number;
  /** The edge the wall is built on. */
  wall?: number;
}

export interface Result {
  /** Seat positions, best first: more points, then the larger single area, then the earlier first placement. */
  order: number[];
  points: number[];
  biggest: number[];
}

export interface Board {
  walls: Uint8Array;
  /** Pawns in the engine's piece order. */
  cell: number[];
  owner: number[];
  kind: number[];
  /** occupied[cell] is 1 when a pawn stands there. */
  occupied: Uint8Array;
  seats: number;
  /** Whether each seat may still break one wall. Always false on a one-on-one board. */
  breaker: boolean[];
  phase: number;
  /** The seat position to act. */
  turn: number;
  /** Placement order as seat positions, and how many placements are done. */
  setup: number[];
  setupAt: number;
  /** One-on-one boards place only square pawns; the three-seat board places one of each kind per seat. */
  duel: boolean;
  /** Tie-break among equal areas: the lower value ranks higher (order of first placement). */
  lead: number[];
  /** The seat position that moves first after setup. */
  first: number;
  /** Walls built so far. */
  built: number;
  result: Result | null;
  /**
   * The game has three seats. On its one-on-one board a tie goes to the lower `lead`; in the two-player game
   * (false) equal cells and equal largest area is a draw.
   */
  trio?: boolean;
}

export function clone(board: Board): Board {
  return {
    walls: board.walls.slice(),
    cell: board.cell.slice(),
    owner: board.owner,
    kind: board.kind,
    occupied: board.occupied.slice(),
    seats: board.seats,
    breaker: board.breaker.slice(),
    phase: board.phase,
    turn: board.turn,
    setup: board.setup,
    setupAt: board.setupAt,
    duel: board.duel,
    lead: board.lead,
    first: board.first,
    built: board.built,
    result: board.result,
    trio: board.trio ?? false,
  };
}

/** The kinds the seat in turn may place. */
export function setupKinds(board: Board): number[] {
  if (board.duel) return [SQUARE];
  const seat = board.setup[board.setupAt] as number;
  const kinds: number[] = [];
  for (const kind of [SQUARE, CIRCLE]) {
    let placed = false;
    for (let pawn = 0; pawn < board.cell.length; pawn += 1) {
      if (board.owner[pawn] === seat && board.kind[pawn] === kind) placed = true;
    }
    if (!placed) kinds.push(kind);
  }
  return kinds;
}

// Every move of a seat, in the engine's order: pawns in piece order, directions east, south, west, north, the one-cell
// step before the two-cell ones. A pawn cannot enter or pass an occupied cell. A path may cross at most one wall, and
// only while the seat still holds its break. `breaker` overrides the seat's own flag (the engine's readings do so).
export function legalMoves(board: Board, seat: number, breaker = board.breaker[seat]): Move[] {
  const { walls, occupied } = board;
  const moves: Move[] = [];
  const seen = new Set<number>();
  const add = (from: number, to: number, a: number, b: number): void => {
    const wa = walls[a] === 1;
    const wb = b >= 0 && walls[b] === 1;
    if (wa && wb) return;
    const brk = wa ? a : wb ? b : -1;
    if (brk >= 0 && !breaker) return;
    const key = (from * TOTAL + to) * (EDGES + 1) + (brk + 1);
    if (seen.has(key)) return;
    seen.add(key);
    moves.push({ from, to, brk });
  };
  for (let pawn = 0; pawn < board.cell.length; pawn += 1) {
    if (board.owner[pawn] !== seat) continue;
    const from = board.cell[pawn] as number;
    const square = board.kind[pawn] === SQUARE;
    for (let d = 0; d < 4; d += 1) {
      const middle = NEIGHBOR[from * 4 + d] as number;
      if (middle < 0 || occupied[middle] === 1) continue;
      const first = EDGE[from * 4 + d] as number;
      add(from, middle, first, -1);
      const d1 = square ? d : (d + 1) % 4;
      const to1 = NEIGHBOR[middle * 4 + d1] as number;
      if (to1 >= 0 && occupied[to1] !== 1) add(from, to1, first, EDGE[middle * 4 + d1] as number);
      if (!square) {
        const d2 = (d + 3) % 4;
        const to2 = NEIGHBOR[middle * 4 + d2] as number;
        if (to2 >= 0 && occupied[to2] !== 1) add(from, to2, first, EDGE[middle * 4 + d2] as number);
      }
    }
  }
  return moves;
}

/** Whether the seat has any move at all (cheaper than listing them). */
export function canMove(board: Board, seat: number): boolean {
  return legalMoves(board, seat).length > 0;
}

/** The edges around a cell that can take a wall: inside the board and not walled. `skip` is treated as open. */
export function openSides(board: Board, cell: number, skip = -1): number[] {
  const sides: number[] = [];
  for (let d = 0; d < 4; d += 1) {
    const edge = EDGE[cell * 4 + d] as number;
    if (edge >= 0 && (board.walls[edge] !== 1 || edge === skip)) sides.push(edge);
  }
  return sides;
}

/** Every decision open to the seat in turn. */
export function legalTurns(board: Board): Turn[] {
  const turns: Turn[] = [];
  if (board.phase === SETUP) {
    const kinds = setupKinds(board);
    for (let cell = 0; cell < TOTAL; cell += 1) {
      if (board.occupied[cell] === 1) continue;
      for (const kind of kinds) turns.push({ place: cell, kind });
    }
    return turns;
  }
  if (board.phase !== MOVE) return turns;
  for (const move of legalMoves(board, board.turn)) {
    for (const wall of openSides(board, move.to, move.brk)) {
      turns.push({ from: move.from, to: move.to, brk: move.brk, wall });
    }
  }
  return turns;
}

// Scratch buffers: the module is single-threaded, and no function below is re-entrant.
const regionOf = new Int8Array(TOTAL);
const queue = new Int8Array(TOTAL);
const sizes: number[] = [];

/** Splits the board into walled areas. Returns the area count; `REGION[cell]` and `regionSizes()[i]` describe them. */
export function regions(board: Board): number {
  const { walls } = board;
  regionOf.fill(-1);
  sizes.length = 0;
  for (let first = 0; first < TOTAL; first += 1) {
    if ((regionOf[first] as number) >= 0) continue;
    const id = sizes.length;
    let head = 0;
    let tail = 0;
    queue[tail++] = first;
    regionOf[first] = id;
    while (head < tail) {
      const cell = queue[head++] as number;
      for (let d = 0; d < 4; d += 1) {
        const to = NEIGHBOR[cell * 4 + d] as number;
        if (to < 0 || (regionOf[to] as number) >= 0 || walls[EDGE[cell * 4 + d] as number] === 1)
          continue;
        regionOf[to] = id;
        queue[tail++] = to;
      }
    }
    sizes.push(tail);
  }
  return sizes.length;
}
/** The area index of each cell after the last `regions` or `territory` call. Copy it before calling them again. */
export const REGION: Readonly<Int8Array> = regionOf;
export const regionSizes = (): readonly number[] => sizes;

export interface Territory {
  /** Cells each seat has sealed: areas that hold only its own pawns. */
  points: number[];
  biggest: number[];
  /** Rivals still share an area in which one of their pawns can move. */
  contested: boolean;
}

export function territory(board: Board): Territory {
  const count = regions(board);
  const owners = new Int8Array(count).fill(-1); // -1 nobody, -2 shared, else the seat
  for (let pawn = 0; pawn < board.cell.length; pawn += 1) {
    const region = regionOf[board.cell[pawn] as number] as number;
    const seat = board.owner[pawn] as number;
    const had = owners[region] as number;
    owners[region] = had === -1 || had === seat ? seat : -2;
  }
  const points = Array<number>(board.seats).fill(0);
  const biggest = Array<number>(board.seats).fill(0);
  let shared = false;
  for (let region = 0; region < count; region += 1) {
    const seat = owners[region] as number;
    if (seat === -2) shared = true;
    if (seat < 0) continue;
    const area = sizes[region] as number;
    points[seat] = (points[seat] as number) + area;
    if (area > (biggest[seat] as number)) biggest[seat] = area;
  }
  let contested = false;
  if (shared) {
    // A pawn in a shared area that can still move keeps the board open; break moves count while a seat holds its break.
    for (let seat = 0; seat < board.seats && !contested; seat += 1) {
      for (const move of legalMoves(board, seat)) {
        if (owners[regionOf[move.from] as number] === -2) {
          contested = true;
          break;
        }
      }
    }
  }
  return { points, biggest, contested };
}

function settle(board: Board, map: Territory): void {
  const order = Array.from({ length: board.seats }, (_, seat) => seat).sort(
    (a, b) =>
      (map.points[b] as number) - (map.points[a] as number) ||
      (map.biggest[b] as number) - (map.biggest[a] as number) ||
      (board.lead[a] as number) - (board.lead[b] as number),
  );
  board.result = { order, points: map.points, biggest: map.biggest };
  board.phase = DONE;
}

// The engine's `proceed`: end the board once no rivals share a live area, else hand the turn to the next seat that can move.
function proceed(board: Board, from: number): void {
  const map = territory(board);
  if (!map.contested) {
    settle(board, map);
    return;
  }
  for (let step = 0; step < board.seats; step += 1) {
    const seat = (from + step) % board.seats;
    if (canMove(board, seat)) {
      board.turn = seat;
      board.phase = MOVE;
      return;
    }
  }
  settle(board, map);
}

/** Plays a turn in place. The turn must be one of `legalTurns(board)`. */
export function play(board: Board, turn: Turn): void {
  if (board.phase === SETUP) {
    const cell = turn.place as number;
    const seat = board.setup[board.setupAt] as number;
    const kind = turn.kind ?? (setupKinds(board)[0] as number);
    board.cell = [...board.cell, cell];
    board.owner = [...board.owner, seat];
    board.kind = [...board.kind, kind];
    board.occupied[cell] = 1;
    board.setupAt += 1;
    if (board.setupAt < board.setup.length) board.turn = board.setup[board.setupAt] as number;
    else proceed(board, board.first);
    return;
  }
  const seat = board.turn;
  const from = turn.from as number;
  const to = turn.to as number;
  const brk = turn.brk ?? -1;
  if (brk >= 0) {
    board.walls[brk] = 0;
    board.breaker[seat] = false;
  }
  const pawn = board.cell.indexOf(from);
  board.cell[pawn] = to;
  board.occupied[from] = 0;
  board.occupied[to] = 1;
  board.walls[turn.wall as number] = 1;
  board.built += 1;
  proceed(board, seat + 1);
}

/** A copy of the board after the turn. */
export function after(board: Board, turn: Turn): Board {
  const next = clone(board);
  play(next, turn);
  return next;
}

const distance = new Int8Array(TOTAL);

/** Steps from the nearest of `sources` to every cell over open edges, pawns ignored; 127 where unreachable. */
export function distances(board: Board, sources: readonly number[], out = distance): Int8Array {
  const { walls } = board;
  out.fill(127);
  let head = 0;
  let tail = 0;
  for (const cell of sources) {
    if (out[cell] === 127) {
      out[cell] = 0;
      queue[tail++] = cell;
    }
  }
  while (head < tail) {
    const cell = queue[head++] as number;
    const next = (out[cell] as number) + 1;
    for (let d = 0; d < 4; d += 1) {
      const to = NEIGHBOR[cell * 4 + d] as number;
      if (to < 0 || out[to] !== 127 || walls[EDGE[cell * 4 + d] as number] === 1) continue;
      out[to] = next;
      queue[tail++] = to;
    }
  }
  return out;
}

export interface Influence {
  /** The seat strictly nearest to each cell by walking distance, or -1 when tied or unreachable. */
  owner: Int8Array;
  counts: number[];
}

/** Who reaches each cell first, as the engine's `expert` bot counts it. */
export function influence(board: Board): Influence {
  const reach: Int8Array[] = [];
  for (let seat = 0; seat < board.seats; seat += 1) {
    const sources: number[] = [];
    for (let pawn = 0; pawn < board.cell.length; pawn += 1) {
      if (board.owner[pawn] === seat) sources.push(board.cell[pawn] as number);
    }
    reach.push(distances(board, sources, new Int8Array(TOTAL)));
  }
  const owner = new Int8Array(TOTAL).fill(-1);
  const counts = Array<number>(board.seats).fill(0);
  for (let cell = 0; cell < TOTAL; cell += 1) {
    let best = 127;
    let who = -1;
    for (let seat = 0; seat < board.seats; seat += 1) {
      const steps = (reach[seat] as Int8Array)[cell] as number;
      if (steps < best) {
        best = steps;
        who = seat;
      } else if (steps === best) who = -1;
    }
    owner[cell] = who;
    if (who >= 0) counts[who] = (counts[who] as number) + 1;
  }
  return { owner, counts };
}

/** A fresh one-on-one board (the two-player game, or with `trio` the second board of a three-player game). */
export function duelBoard(leader = 0, trio = false): Board {
  const board: Board = {
    walls: new Uint8Array(EDGES),
    cell: [],
    owner: [],
    kind: [],
    occupied: new Uint8Array(TOTAL),
    seats: 2,
    breaker: [false, false],
    phase: SETUP,
    turn: leader,
    setup: [leader, 1 - leader, 1 - leader, leader],
    setupAt: 0,
    duel: true,
    lead: leader === 0 ? [0, 1] : [1, 0],
    first: leader,
    built: 0,
    result: null,
    trio,
  };
  // The engine lays the leader's two round pawns on 8 and 40, then the follower's on 12 and 36.
  for (const [seat, cells] of [
    [leader, [8, 40]],
    [1 - leader, [12, 36]],
  ] as const) {
    for (const cell of cells) {
      board.cell.push(cell);
      board.owner.push(seat);
      board.kind.push(CIRCLE);
      board.occupied[cell] = 1;
    }
  }
  return board;
}

/** A fresh three-seat first board: seat 0 places first and last, and every seat holds one break. */
export function trioBoard(): Board {
  return {
    walls: new Uint8Array(EDGES),
    cell: [],
    owner: [],
    kind: [],
    occupied: new Uint8Array(TOTAL),
    seats: 3,
    breaker: [true, true, true],
    phase: SETUP,
    turn: 0,
    setup: [0, 1, 2, 2, 1, 0],
    setupAt: 0,
    duel: false,
    lead: [0, 1, 2],
    first: 0,
    built: 0,
    result: null,
    trio: true,
  };
}

/** The board as text: `A`, `B`, `C` for seat positions 0, 1, 2, `o` round, `#` square. */
export function render(board: Board): string {
  const lines = ['     a   b   c   d   e   f   g', `   +${'---+'.repeat(SIZE)}`];
  for (let y = 0; y < SIZE; y += 1) {
    let row = `${String(y + 1).padStart(2)} |`;
    let under = '   +';
    for (let x = 0; x < SIZE; x += 1) {
      const cell = y * SIZE + x;
      const pawn = board.cell.indexOf(cell);
      row +=
        pawn >= 0
          ? `${'ABC'[board.owner[pawn] as number] ?? '?'}${board.kind[pawn] === CIRCLE ? 'o' : '#'}`.padEnd(
              3,
            )
          : ' . ';
      row += x === SIZE - 1 || board.walls[cell] === 1 ? '|' : ' ';
      under += `${y === SIZE - 1 || board.walls[TOTAL + cell] === 1 ? '---' : '   '}+`;
    }
    lines.push(row, under);
  }
  return lines.join('\n');
}

/**
 * What a finished board is worth to a seat, as a chance of surviving the game: 1 a win, 0 a loss, 0.5 a drawn
 * two-player game. On the three-seat first board first place is 1 and the other two go to a one-on-one board:
 * `second` and `third` are the survival chances from there (the second leads that board).
 */
export function utility(board: Board, seat: number, second = 0.5, third = 0.5): number {
  const result = board.result;
  if (!result) throw new Error('the board is not finished');
  const place = result.order.indexOf(seat);
  if (board.seats === 3) return place === 0 ? 1 : place === 1 ? second : third;
  const [a, b] = result.order as [number, number];
  const tied = result.points[a] === result.points[b] && result.biggest[a] === result.biggest[b];
  if (tied && !board.trio) return 0.5;
  return place === 0 ? 1 : 0;
}
