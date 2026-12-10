// Wall Go board, rules and territory (GAMES-14): the types, constants, geometry, seat helpers, move generation and
// territory scoring every other module of the game reads. It imports nothing from the bot, the rules or the AI seat.

import { botLevel, levelTable, type BotLevel } from '../../bots.ts';
import type { RngState } from '../../rng.ts';
import type { Millis } from '../../types.ts';
import { required } from '../shared/required.ts';

export const SIZE = 7;
export const TOTAL = SIZE * SIZE;
const DIRECTIONS: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
const KINDS = ['square', 'circle'] as const;
/**
 * The squares each seat's pawns start on in the two-seat season 2 variant, as 1-based [column, row] (GAMES-14): four
 * squares mirrored about the board's centre ← a site choice, the source names none. Seat A is the first entry.
 */
export const CLASSIC_FIXED_SQUARES: readonly (readonly (readonly [number, number])[])[] = [
  [
    [2, 2],
    [6, 6],
  ],
  [
    [6, 2],
    [2, 6],
  ],
];
const TURN_TIME = 90000;
export const SOLO_TURNS = 8;
const DUEL_CIRCLES: readonly (readonly number[])[] = [
  [8, 40],
  [12, 36],
];
const BOT_TIMES = levelTable({ beginner: 1650, easy: 1200, normal: 950, hard: 700, expert: 500 });

export type Kind = (typeof KINDS)[number];
export type Phase = 'setup' | 'move' | 'wall' | 'finished';

export interface WallSeat {
  id: string;
  name: string;
  color: number;
  bot: boolean;
  botDifficulty?: BotLevel | undefined;
  /** The server drives this seat like a person, within the turn limit; the limit itself runs out as `expert` (ADMIN-3, ADMIN-4). */
  ai?: true;
  breaker: boolean;
  left: boolean;
}

export interface Pawn {
  id: string;
  color: number;
  kind?: Kind | undefined;
  cell: number;
}

export interface Move {
  from: number;
  to: number;
  break?: string;
}

export interface Border {
  from: number;
  to: number;
  edge: string;
}

export interface Standing {
  id: string;
  points: number;
  biggest: number;
  left?: boolean;
}

export interface WallResult {
  winners: string[];
  ranking: string[];
  scores: Standing[];
  pieces: Record<string, number>;
}

export interface WallState {
  rng: RngState;
  /** The room's computer level, for seats without their own. */
  difficulty: string;
  seats: WallSeat[];
  /** Walls as `a:b` edges in the order they were built. */
  walls: string[];
  pieces: Pawn[];
  phase: Phase;
  index: number;
  turn: number;
  turns: number;
  moved: number | null;
  result: WallResult | null;
  round: number;
  duel: boolean;
  skipped: string[];
  departed: string[];
  standings: Standing[] | null;
  plan: string | null;
  /** Seat ids in placement order. */
  setup: string[];
  dueAt: number | null;
  survivor?: string | undefined;
  firstResult?: Standing | undefined;
  closing?: { walls: string[]; pieces: Pawn[] } | undefined;
  /** The season 2 rules (GAMES-14); absent on the season 3 rules. */
  variant?: 'classic' | undefined;
}

export interface WallOptions {
  difficulty?: string;
  botDifficulty?: BotLevel;
  /** `classic` plays the season 2 rules (GAMES-14, GAMES-23). */
  variant?: 'classic';
  /** The room's variant as the server passes it; `classic` is the same as `variant`. */
  matchVariant?: string;
}

export interface WallView {
  size: number;
  turn: number;
  phase: Phase;
  round: number;
  duel: boolean;
  survivor?: string | undefined;
  activeId: string | null;
  seats: WallSeat[];
  pieces: Pawn[];
  walls: string[];
  dueAt: number | null;
  setupKind: Kind | null;
  setupKinds: Kind[];
  moves: Move[];
  borders: Border[];
  moved: number | null;
  skipped: string[];
  standings: Standing[] | null;
  closing: { walls: string[]; pieces: Pawn[] } | null;
  result: WallResult | null;
  /** `classic` on the season 2 rules; absent on the season 3 rules. */
  variant?: 'classic';
}

/** The room's result by seat index: the share of the game's points, the line shown and the pieces won. */
export interface WallRoomResult {
  scores: number[];
  messages: string[];
  pieces: number[];
}

export type WallAction = Record<string, unknown>;

export type WallSet = ReadonlySet<string>;

export const edge = (a: number, b: number): string =>
  a < b ? `${String(a)}:${String(b)}` : `${String(b)}:${String(a)}`;

export function neighbor(cell: number, [dx, dy]: readonly [number, number]): number {
  const x = (cell % SIZE) + dx;
  const y = Math.floor(cell / SIZE) + dy;
  return x < 0 || y < 0 || x >= SIZE || y >= SIZE ? -1 : y * SIZE + x;
}

export const isClassic = (game: WallState): boolean => game.variant === 'classic';

export const seatOf = (game: WallState, id: string): WallSeat =>
  required(
    game.seats.find((seat) => seat.id === id),
    `seat ${id}`,
  );

export function actor(game: WallState): WallSeat {
  return game.phase === 'setup'
    ? seatOf(game, required(game.setup[game.index], 'setup turn'))
    : required(game.seats[game.index], 'seat in turn');
}

// An AI seat plays the built-in expert whenever the engine moves for it.
export const levelOf = (game: WallState, seat: WallSeat): BotLevel =>
  seat.ai ? 'expert' : botLevel(seat, game.difficulty);

export const playing = (game: WallState, seat: WallSeat): boolean =>
  !seat.left && seat.id !== game.survivor;
export const orderByArea = (a: Standing, b: Standing): number =>
  b.points - a.points || b.biggest - a.biggest;
export const weight = (entry: Standing): number => entry.points + entry.biggest / 100;
export const byId = <T extends { id: string }>(list: readonly T[], id: string): T | undefined =>
  list.find((entry) => entry.id === id);

export function setupKinds(game: WallState): Kind[] {
  if (isClassic(game)) return ['circle'];
  if (game.duel) return ['square'];
  const placed = game.pieces
    .filter((piece) => piece.id === actor(game).id)
    .map((piece) => piece.kind);
  return KINDS.filter((kind) => !placed.includes(kind));
}

export function layDuel(game: WallState, first: WallSeat, second: WallSeat): void {
  game.duel = true;
  game.setup = [first.id, second.id, second.id, first.id];
  game.walls = [];
  game.pieces = [first, second].flatMap((seat, index) =>
    required(DUEL_CIRCLES[index], 'duel squares').map((cell): Pawn => ({
      id: seat.id,
      color: seat.color,
      kind: 'circle',
      cell,
    })),
  );
  for (const seat of game.seats) seat.breaker = false;
}

// The season 2 start (GAMES-14): two seats begin with two pawns each on fixed squares and place two more A, B, B, A with
// no break; three or four seats place two pawns each in order and back, and each holds one break.
export function layClassic(game: WallState): void {
  if (game.seats.length !== 2) return;
  const [a, b] = game.seats as [WallSeat, WallSeat];
  game.setup = [a.id, b.id, b.id, a.id];
  game.pieces = [a, b].flatMap((seat, index) =>
    required(CLASSIC_FIXED_SQUARES[index], 'fixed squares').map(([column, row]): Pawn => ({
      id: seat.id,
      color: seat.color,
      kind: 'circle',
      cell: (row - 1) * SIZE + (column - 1),
    })),
  );
  for (const seat of game.seats) seat.breaker = false;
}

export function schedule(game: WallState, now: Millis, keep = false): void {
  if (game.phase === 'finished') {
    game.dueAt = null;
    return;
  }
  const current = actor(game);
  if (current.left) game.dueAt = now;
  else if (current.bot && !current.ai) game.dueAt = now + BOT_TIMES[levelOf(game, current)];
  else if (!keep) game.dueAt = now + TURN_TIME;
}

export function borders(walls: WallSet, cell: number): Border[] {
  return DIRECTIONS.map((direction) => neighbor(cell, direction))
    .filter((other) => other >= 0 && !walls.has(edge(cell, other)))
    .map((other) => ({ from: cell, to: other, edge: edge(cell, other) }));
}

// The season 2 moves (GAMES-14): a break of a wall beside an own pawn (once a board), then 0, 1 or 2 squares, straight
// or with one turn, never through a pawn or a wall, to a square with a side to wall. Pawn kinds do not matter.
export function classicChoices(seat: WallSeat, walls: WallSet, pieces: readonly Pawn[]): Move[] {
  const occupied = new Set(pieces.map((piece) => piece.cell));
  const own = pieces.filter((piece) => piece.id === seat.id);
  const breaks: (string | undefined)[] = [undefined];
  if (seat.breaker) {
    for (const piece of own) {
      for (const vector of DIRECTIONS) {
        const other = neighbor(piece.cell, vector);
        const link = other < 0 ? undefined : edge(piece.cell, other);
        if (link && walls.has(link) && !breaks.includes(link)) breaks.push(link);
      }
    }
  }
  const moves: Move[] = [];
  for (const broken of breaks) {
    const standing = broken ? new Set([...walls].filter((wall) => wall !== broken)) : walls;
    for (const piece of own) {
      const reach = new Set<number>([piece.cell]);
      for (const [direction, vector] of DIRECTIONS.entries()) {
        const middle = neighbor(piece.cell, vector);
        if (middle < 0 || occupied.has(middle) || standing.has(edge(piece.cell, middle))) continue;
        reach.add(middle);
        for (const turn of [direction, (direction + 1) % 4, (direction + 3) % 4]) {
          const to = neighbor(middle, required(DIRECTIONS[turn], 'direction'));
          if (to >= 0 && !occupied.has(to) && !standing.has(edge(middle, to))) reach.add(to);
        }
      }
      for (const to of reach) {
        if (borders(standing, to).length) {
          moves.push({ from: piece.cell, to, ...(broken && { break: broken }) });
        }
      }
    }
  }
  return moves;
}

export function choices(
  game: WallState,
  seat: WallSeat,
  walls: WallSet,
  pieces: readonly Pawn[],
): Move[] {
  if (isClassic(game)) return classicChoices(seat, walls, pieces);
  const occupied = new Set(pieces.map((piece) => piece.cell));
  const paths = new Map<string, Move>();
  const add = (from: number, to: number, links: string[]): void => {
    const [broken, ...more] = links.filter((link) => walls.has(link));
    if (more.length || (broken && !seat.breaker)) return;
    paths.set(`${String(from)}>${String(to)}>${broken ?? ''}`, {
      from,
      to,
      ...(broken && { break: broken }),
    });
  };
  for (const piece of pieces) {
    if (piece.id !== seat.id) continue;
    for (const [direction, vector] of DIRECTIONS.entries()) {
      const middle = neighbor(piece.cell, vector);
      if (middle < 0 || occupied.has(middle)) continue;
      const first = edge(piece.cell, middle);
      add(piece.cell, middle, [first]);
      const turns =
        piece.kind === 'square' ? [direction] : [(direction + 1) % 4, (direction + 3) % 4];
      for (const turn of turns) {
        const to = neighbor(middle, required(DIRECTIONS[turn], 'direction'));
        if (to >= 0 && !occupied.has(to)) add(piece.cell, to, [first, edge(middle, to)]);
      }
    }
  }
  return [...paths.values()];
}

export function passages(walls: WallSet): number[][] {
  return Array.from({ length: TOTAL }, (_, cell) =>
    DIRECTIONS.map((vector) => neighbor(cell, vector)).filter(
      (other) => other >= 0 && !walls.has(edge(cell, other)),
    ),
  );
}

export function regions(open: readonly number[][]): { region: number[]; sizes: number[] } {
  const region = Array<number>(TOTAL).fill(-1);
  const sizes: number[] = [];
  for (let first = 0; first < TOTAL; first += 1) {
    if ((region[first] ?? -1) >= 0) continue;
    const cells = [first];
    region[first] = sizes.length;
    // The list grows while it is walked, so every cell reached is visited in turn.
    for (const cell of cells) {
      for (const to of open[cell] ?? []) {
        if ((region[to] ?? -1) < 0) {
          region[to] = sizes.length;
          cells.push(to);
        }
      }
    }
    sizes.push(cells.length);
  }
  return { region, sizes };
}

export interface TerritoryMap {
  entries: Standing[];
  contested: boolean;
  open: number[][];
}

// contested: rivals share an area in which a pawn can still move. Rivals stuck together can never be walled apart.
export function territory(game: WallState, walls: WallSet, pieces: readonly Pawn[]): TerritoryMap {
  const open = passages(walls);
  const { region, sizes } = regions(open);
  const owners = sizes.map(() => new Set<string>());
  for (const piece of pieces) owners[region[piece.cell] ?? 0]?.add(piece.id);
  const shared = new Set(
    pieces
      .filter((piece) => (owners[region[piece.cell] ?? 0]?.size ?? 0) > 1)
      .map((piece) => piece.cell),
  );
  const entries: Standing[] = game.seats
    .filter((seat) => playing(game, seat))
    .map(({ id }) => ({ id, points: 0, biggest: 0 }));
  for (const [index, ids] of owners.entries()) {
    const entry = ids.size === 1 ? entries.find((seat) => ids.has(seat.id)) : undefined;
    if (!entry) continue;
    const area = sizes[index] ?? 0;
    entry.points += area;
    entry.biggest = Math.max(entry.biggest, area);
  }
  const contested =
    shared.size > 0 &&
    game.seats.some(
      (seat) =>
        playing(game, seat) &&
        choices(game, seat, walls, pieces).some(
          (move) => (move.from !== move.to || !isClassic(game)) && shared.has(move.from),
        ),
    );
  // season 2 (GAMES-14): once no pawn can move, rivals stuck in one area each count only the squares they stand on
  if (isClassic(game) && !contested) {
    for (const [index, ids] of owners.entries()) {
      if (ids.size < 2) continue;
      for (const entry of entries.filter((seat) => ids.has(seat.id))) {
        const held = pieces.filter(
          (piece) => piece.id === entry.id && (region[piece.cell] ?? 0) === index,
        ).length;
        entry.points += held;
        entry.biggest = Math.max(entry.biggest, held);
      }
    }
  }
  return { entries, contested, open };
}

export const territoryNow = (game: WallState): TerritoryMap =>
  territory(game, new Set(game.walls), game.pieces);

export const playingIds = (game: WallState): string[] =>
  game.seats.filter((other) => playing(game, other)).map((other) => other.id);
