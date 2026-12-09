// Wall Go (벽바둑 2), ported from games/wall-board.mjs and its server.mjs handlers (ARCH-7, ARCH-13): pawns on a
// seven-by-seven grid, a move and a wall per turn, a break once per seat, territory scored when walls part the
// rivals (GAMES-14). Every legacy view, result and refusal is kept as it was, Korean text included.

import { atLeast, botLevel, levelTable, type BotLevel } from '../bots.ts';
import { createRng, pick, shuffle, type RngState } from '../rng.ts';
import type { GameEngine, Millis, Seat, SeatInfo, Step, Viewer } from '../types.ts';
import { cloneState, seatId, UNAVAILABLE } from './shared/match.ts';
import { required } from './shared/required.ts';
import { searchRoots, type SearchRoot } from './boundary/search.ts';

// 3: the expert bot reads three turns ahead, so its choices for a seed change (T254).
// 4: the expert bot takes the first equal-best root instead of drawing among them (T259).
// 5: on three playing seats the expert bot reads every seat as playing for its own lead (max^n), so its choices change (T260).
// 6: the expert reading prices a break by how open the board is, so three-seat expert choices change (T261).
// 7: the expert bot plays the first root of the measured tree search and AI seats are offered its most visited roots (T276).
// 8: the season 2 variant `classic` is added (T296); the season 3 rules are unchanged.
export const ENGINE_VERSION = 8;

const SIZE = 7;
const TOTAL = SIZE * SIZE;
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
/** The most playing seats the `expert` tree search reads; a larger classic table plays `rootsOf`'s reading. */
const SEARCH_SEATS = 3;
const TURN_TIME = 90000;
const SOLO_TURNS = 8;
const DUEL_CIRCLES: readonly (readonly number[])[] = [
  [8, 40],
  [12, 36],
];
const BREAK_COST = 2.5;
const CLUTTER = 0.8;
const OPEN_BORDER = 0.6;
// How a computer weighs a board, in cells of lead.
const DECIDED = 60; // a board that ends won; one that a rival's reply ends lost costs as much
const CLOSING = 0.5; // ending a board it trails beats playing on for the same margin
const CUT_COST = 100; // each settled cell of its own a move gives up: above DECIDED, so land is never traded for time
const CANDIDATES = 6; // moves the hard level reads ahead
const REPLIES = 3; // rival answers it braces for after each of them
// How far below its best move each level strays, calibrated against the reference player (GAMES-20, T077 report).
// easy also keeps to the better half of its moves; beginner takes any legal move and wall.
const SLACK = levelTable({ beginner: Infinity, easy: 7, normal: 4.5, hard: 3, expert: 0 });
// hard reads its best moves and braces for the next seat's best answers to each.
interface Depth {
  candidates: number;
  replies: number;
}
const LOOKAHEAD = levelTable<Depth | null>({
  beginner: null,
  easy: null,
  normal: null,
  hard: { candidates: CANDIDATES, replies: REPLIES },
  expert: null,
});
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

type WallSet = ReadonlySet<string>;

const edge = (a: number, b: number): string =>
  a < b ? `${String(a)}:${String(b)}` : `${String(b)}:${String(a)}`;

function neighbor(cell: number, [dx, dy]: readonly [number, number]): number {
  const x = (cell % SIZE) + dx;
  const y = Math.floor(cell / SIZE) + dy;
  return x < 0 || y < 0 || x >= SIZE || y >= SIZE ? -1 : y * SIZE + x;
}

const isClassic = (game: WallState): boolean => game.variant === 'classic';

const seatOf = (game: WallState, id: string): WallSeat =>
  required(
    game.seats.find((seat) => seat.id === id),
    `seat ${id}`,
  );

function actor(game: WallState): WallSeat {
  return game.phase === 'setup'
    ? seatOf(game, required(game.setup[game.index], 'setup turn'))
    : required(game.seats[game.index], 'seat in turn');
}

// An AI seat plays the built-in expert whenever the engine moves for it.
const levelOf = (game: WallState, seat: WallSeat): BotLevel =>
  seat.ai ? 'expert' : botLevel(seat, game.difficulty);

const playing = (game: WallState, seat: WallSeat): boolean =>
  !seat.left && seat.id !== game.survivor;
const orderByArea = (a: Standing, b: Standing): number =>
  b.points - a.points || b.biggest - a.biggest;
const weight = (entry: Standing): number => entry.points + entry.biggest / 100;
const byId = <T extends { id: string }>(list: readonly T[], id: string): T | undefined =>
  list.find((entry) => entry.id === id);

function setupKinds(game: WallState): Kind[] {
  if (isClassic(game)) return ['circle'];
  if (game.duel) return ['square'];
  const placed = game.pieces
    .filter((piece) => piece.id === actor(game).id)
    .map((piece) => piece.kind);
  return KINDS.filter((kind) => !placed.includes(kind));
}

function layDuel(game: WallState, first: WallSeat, second: WallSeat): void {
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
function layClassic(game: WallState): void {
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

function schedule(game: WallState, now: Millis, keep = false): void {
  if (game.phase === 'finished') {
    game.dueAt = null;
    return;
  }
  const current = actor(game);
  if (current.left) game.dueAt = now;
  else if (current.bot && !current.ai) game.dueAt = now + BOT_TIMES[levelOf(game, current)];
  else if (!keep) game.dueAt = now + TURN_TIME;
}

function borders(walls: WallSet, cell: number): Border[] {
  return DIRECTIONS.map((direction) => neighbor(cell, direction))
    .filter((other) => other >= 0 && !walls.has(edge(cell, other)))
    .map((other) => ({ from: cell, to: other, edge: edge(cell, other) }));
}

// The season 2 moves (GAMES-14): a break of a wall beside an own pawn (once a board), then 0, 1 or 2 squares, straight
// or with one turn, never through a pawn or a wall, to a square with a side to wall. Pawn kinds do not matter.
function classicChoices(seat: WallSeat, walls: WallSet, pieces: readonly Pawn[]): Move[] {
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

function choices(game: WallState, seat: WallSeat, walls: WallSet, pieces: readonly Pawn[]): Move[] {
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

function passages(walls: WallSet): number[][] {
  return Array.from({ length: TOTAL }, (_, cell) =>
    DIRECTIONS.map((vector) => neighbor(cell, vector)).filter(
      (other) => other >= 0 && !walls.has(edge(cell, other)),
    ),
  );
}

function regions(open: readonly number[][]): { region: number[]; sizes: number[] } {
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

interface TerritoryMap {
  entries: Standing[];
  contested: boolean;
  open: number[][];
}

// contested: rivals share an area in which a pawn can still move. Rivals stuck together can never be walled apart.
function territory(game: WallState, walls: WallSet, pieces: readonly Pawn[]): TerritoryMap {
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

const territoryNow = (game: WallState): TerritoryMap =>
  territory(game, new Set(game.walls), game.pieces);

function finish(game: WallState, ranked: Standing[]): void {
  const watcher = game.seats.find((seat) => seat.id === game.survivor && !seat.left);
  const ranking = [
    ...(watcher ? [watcher.id] : []),
    ...ranked.map((entry) => entry.id),
    ...game.departed.slice().reverse(),
  ];
  const trio = game.seats.length === 3 && !isClassic(game);
  const stayed = (id: string): boolean => !game.departed.includes(id);
  const first = required(ranked[0], 'first place');
  const winners = trio
    ? ranking.slice(0, 2).filter(stayed)
    : ranked.filter((entry) => orderByArea(first, entry) === 0).map((entry) => entry.id);
  if (trio) game.survivor ??= winners[0];
  game.result = {
    winners,
    ranking,
    scores: ranking.map(
      (id) =>
        (id === game.firstResult?.id ? game.firstResult : byId(ranked, id)) ?? {
          id,
          points: 0,
          biggest: 0,
          left: true,
        },
    ),
    // a legend game pays no pieces (GAMES-23)
    pieces: Object.fromEntries(
      game.seats.length > 1 && !isClassic(game) ? winners.map((id) => [id, 1]) : [],
    ),
  };
  game.phase = 'finished';
  game.plan = null;
  game.turn += 1;
  game.dueAt = null;
}

function startRematch(game: WallState, ranked: Standing[], now: Millis): void {
  const [first, ...challengers] = ranked;
  const [a, b] = challengers.map((result) => seatOf(game, result.id));
  game.round = 2;
  game.survivor = required(first, 'first place').id;
  game.firstResult = first;
  game.standings = ranked;
  // The settled first-round board, kept so each screen can show whose land was whose before the one-on-one is laid out.
  game.closing = { walls: [...game.walls], pieces: game.pieces.map((piece) => ({ ...piece })) };
  layDuel(game, required(a, 'challenger'), required(b, 'challenger'));
  game.turns = 0;
  game.index = 0;
  game.moved = null;
  game.plan = null;
  game.skipped = [];
  game.phase = 'setup';
  game.turn += 1;
  schedule(game, now);
}

function settle(game: WallState, map: TerritoryMap, now: Millis): void {
  const lead = (entry: Standing): number => game.setup.indexOf(entry.id);
  const ranked = [...map.entries].sort((a, b) => orderByArea(a, b) || lead(a) - lead(b));
  if (!isClassic(game) && game.round === 1 && game.seats.length === 3 && ranked.length === 3) {
    startRematch(game, ranked, now);
  } else finish(game, ranked);
}

function proceed(game: WallState, now: Millis, from: number): void {
  const map = territoryNow(game);
  game.plan = null;
  if (
    (!map.contested && map.entries.length > 1) ||
    (game.seats.length === 1 && game.turns >= SOLO_TURNS)
  ) {
    settle(game, map, now);
    return;
  }
  game.skipped = [];
  for (let step = 0; step < game.seats.length; step += 1) {
    const index = (from + step) % game.seats.length;
    const seat = required(game.seats[index], 'seat');
    if (!playing(game, seat)) continue;
    if (choices(game, seat, new Set(game.walls), game.pieces).length) {
      game.index = index;
      game.phase = 'move';
      game.moved = null;
      game.turn += 1;
      schedule(game, now);
      return;
    }
    game.skipped.push(seat.id);
  }
  settle(game, map, now);
}

function advanceSetup(game: WallState, now: Millis): void {
  game.index += 1;
  if (game.index < game.setup.length) {
    game.turn += 1;
    schedule(game, now);
    return;
  }
  proceed(
    game,
    now,
    game.seats.findIndex((seat) => seat.id === game.setup[0]),
  );
}

/** Plays one move; returns true, or a refusal reason (an empty one for the generic refusal). */
function play(game: WallState, id: string, move: WallAction | null, now: Millis): true | string {
  if (game.phase === 'finished' || !move || typeof move !== 'object') return '';
  const seat = actor(game);
  if (seat.id !== id || seat.left) return '내 차례가 되면 말을 움직일 수 있어요.';
  if (game.phase === 'setup' && move.action === 'setup') {
    const allowed = setupKinds(game);
    const kind = (move.kind ?? allowed[0]) as Kind;
    const cell = move.cell;
    if (
      !allowed.includes(kind) ||
      typeof cell !== 'number' ||
      !Number.isInteger(cell) ||
      cell < 0 ||
      cell >= TOTAL ||
      game.pieces.some((piece) => piece.cell === cell)
    ) {
      return '놓을 말과 비어 있는 칸을 골라 주세요.';
    }
    game.pieces.push({ id, color: seat.color, kind, cell });
    advanceSetup(game, now);
    return true;
  }
  if (game.phase === 'move' && move.action === 'move') {
    const option = choices(game, seat, new Set(game.walls), game.pieces).find(
      (path) =>
        path.from === move.from &&
        path.to === move.to &&
        (path.break ?? null) === ((move.break as string | null | undefined) ?? null),
    );
    if (!option) return '고른 말로 이동할 수 있는 칸을 선택해 주세요.';
    if (option.break) {
      game.walls = game.walls.filter((wall) => wall !== option.break);
      seat.breaker = false;
    }
    required(
      game.pieces.find((piece) => piece.cell === option.from),
      'moving pawn',
    ).cell = option.to;
    game.moved = option.to;
    game.phase = 'wall';
    game.turn += 1;
    schedule(game, now, true);
    return true;
  }
  if (game.phase === 'wall' && move.action === 'wall') {
    const option = borders(new Set(game.walls), required(game.moved, 'moved pawn')).find(
      (link) => link.edge === move.edge,
    );
    if (!option) return '이동한 칸에 맞닿은 빈 변에 벽을 놓아 주세요.';
    game.walls.push(option.edge);
    game.turns += 1;
    proceed(game, now, game.index + 1);
    return true;
  }
  return '';
}

function distances(open: readonly number[][], sources: readonly number[]): number[] {
  const steps = Array<number>(TOTAL).fill(Infinity);
  for (const cell of sources) steps[cell] = 0;
  const queue = [...sources];
  for (const from of queue) {
    for (const to of open[from] ?? []) {
      if (steps[to] === Infinity) {
        steps[to] = (steps[from] ?? 0) + 1;
        queue.push(to);
      }
    }
  }
  return steps;
}

// Bot estimate: a cell leans to the player whose nearest piece is strictly closest; equal distances lean to nobody.
function influence(
  ids: readonly string[],
  open: readonly number[][],
  pieces: readonly { id: string; cell: number }[],
): { owner: number[]; counts: number[] } {
  const reach = ids.map((id) =>
    distances(
      open,
      pieces.filter((piece) => piece.id === id).map((piece) => piece.cell),
    ),
  );
  const owner = Array<number>(TOTAL).fill(-1);
  const counts = ids.map(() => 0);
  for (let cell = 0; cell < TOTAL; cell += 1) {
    let best = Infinity;
    for (const [index, steps] of reach.entries()) {
      const step = steps[cell] ?? Infinity;
      if (step < best) {
        best = step;
        owner[cell] = index;
      } else if (step === best) owner[cell] = -1;
    }
    const taken = owner[cell] ?? -1;
    if (taken >= 0) counts[taken] = (counts[taken] ?? 0) + 1;
  }
  return { owner, counts };
}

interface Outlook {
  value: number;
  settled: number;
  live: boolean;
}

// A seat's standing on a board, in cells of lead. reply marks a board the rival moved last.
function outlook(
  game: WallState,
  id: string,
  walls: WallSet,
  pieces: readonly Pawn[],
  built: string | null,
  reply = false,
): Outlook {
  const map = territory(game, walls, pieces);
  const mine = map.entries.findIndex((entry) => entry.id === id);
  const settled = required(map.entries[mine], 'own standing').points;
  if (map.entries.length === 1) return { value: settled, settled, live: true };
  const lead = (values: readonly number[]): number =>
    (values[mine] ?? 0) - Math.max(...values.filter((_, index) => index !== mine));
  if (!map.contested) {
    const margin = lead(map.entries.map(weight));
    return {
      value:
        margin + (margin > 0 ? DECIDED : margin === 0 ? DECIDED / 2 : reply ? -DECIDED : CLOSING),
      settled,
      live: false,
    };
  }
  const { owner, counts } = influence(
    map.entries.map((entry) => entry.id),
    map.open,
    pieces,
  );
  const [a, b] = built ? built.split(':').map((cell) => owner[Number(cell)] ?? -1) : [-1, -1];
  let gaps = 0;
  for (let cell = 0; cell < TOTAL; cell += 1) {
    if (owner[cell] === mine) {
      gaps += (map.open[cell] ?? []).filter((other) => owner[other] !== mine).length;
    }
  }
  return {
    value:
      lead(counts) -
      gaps * OPEN_BORDER +
      (a !== b ? 0 : a === mine ? -CLUTTER : (a ?? -1) >= 0 ? CLUTTER / 2 : 0),
    settled,
    live: true,
  };
}

export interface Prospect {
  move: Move;
  edge: string;
  walls: Set<string>;
  pieces: Pawn[];
  live: boolean;
  toll: number;
  value: number;
}

// Every move and wall a seat can make, best first. toll is what the move itself costs: a spent break and settled land given up.
function prospects(
  game: WallState,
  seat: WallSeat,
  walls: WallSet,
  pieces: readonly Pawn[],
): Prospect[] {
  const { entries } = territory(game, walls, pieces);
  const held = required(
    entries.find((entry) => entry.id === seat.id),
    'own standing',
  ).points;
  const list: Prospect[] = [];
  for (const move of choices(game, seat, walls, pieces)) {
    const moved = pieces.map((piece) =>
      piece.cell === move.from ? { ...piece, cell: move.to } : piece,
    );
    const base = new Set(walls);
    if (move.break) base.delete(move.break);
    for (const side of borders(base, move.to)) {
      const built = new Set(base).add(side.edge);
      const { value, settled, live } = outlook(game, seat.id, built, moved, side.edge);
      const toll =
        (move.break ? BREAK_COST : 0) + (live ? Math.max(0, held - settled) * CUT_COST : 0);
      list.push({
        move,
        edge: side.edge,
        walls: built,
        pieces: moved,
        live,
        toll,
        value: value - toll,
      });
    }
  }
  return list.sort((a, b) => b.value - a.value);
}

function foresight(game: WallState, seat: WallSeat, option: Prospect, depth: Depth): number {
  if (!option.live) return option.value;
  const start = game.seats.indexOf(seat);
  for (let step = 1; step < game.seats.length; step += 1) {
    const rival = required(game.seats[(start + step) % game.seats.length], 'rival');
    if (!playing(game, rival)) continue;
    const answers = prospects(game, rival, option.walls, option.pieces).slice(0, depth.replies);
    if (answers.length) {
      return (
        Math.min(
          ...answers.map(
            (reply) => outlook(game, seat.id, reply.walls, reply.pieces, null, true).value,
          ),
        ) - option.toll
      );
    }
  }
  return option.value;
}

// A computer's move and the wall it plans with it. expert plays the first root of `rootsOf` (GAMES-14), which draws
// nothing from the game RNG; the lower levels pick among their one-turn or two-turn readings.
function scheme(game: WallState, seat: WallSeat): { move: Move; edge: string } {
  const level = levelOf(game, seat);
  if (level === 'expert') {
    const { move, edge } = required(rootsOf(game, seat)[0], 'first root');
    return { move, edge };
  }
  let options = prospects(game, seat, new Set(game.walls), game.pieces);
  const depth = LOOKAHEAD[level];
  if (depth) {
    options = options.slice(0, depth.candidates);
    for (const option of options) option.value = foresight(game, seat, option, depth);
    options.sort((a, b) => b.value - a.value);
  }
  const best = required(options[0], 'first option').value;
  const near = options.filter((option) => option.value >= best - SLACK[level]);
  return pick(game.rng, level === 'easy' ? near.slice(0, Math.ceil(options.length / 2)) : near);
}

const playingIds = (game: WallState): string[] =>
  game.seats.filter((other) => playing(game, other)).map((other) => other.id);

// The `expert` placement value of a pawn on an open cell: the cells its seat reaches first minus the largest rival's,
// less a tenth of its distance from the centre (GAMES-14, ADMIN-8).
function placementValue(game: WallState, seat: WallSeat, cell: number): number {
  const ids = playingIds(game);
  const mine = ids.indexOf(seat.id);
  const { counts } = influence(ids, passages(new Set(game.walls)), [
    ...game.pieces,
    { id: seat.id, cell },
  ]);
  const offset = Math.abs((cell % SIZE) - 3) + Math.abs(Math.floor(cell / SIZE) - 3);
  return (
    (counts[mine] ?? 0) - Math.max(0, ...counts.filter((_, index) => index !== mine)) - offset / 10
  );
}

function placement(game: WallState, seat: WallSeat): WallAction {
  const level = levelOf(game, seat);
  const options = Array.from({ length: TOTAL }, (_, cell) => cell)
    .filter((cell) => !game.pieces.some((piece) => piece.cell === cell))
    .map((cell) => ({ cell, value: placementValue(game, seat, cell) }))
    .sort((a, b) => b.value - a.value);
  const pool = options.slice(
    0,
    atLeast(level, 'hard') ? 2 : level === 'normal' ? 5 : Math.ceil(options.length / 2),
  );
  return {
    action: 'setup',
    kind: pick(game.rng, setupKinds(game)),
    cell: pick(game.rng, pool).cell,
  };
}

// An AI seat whose move came through `act` and ran out of time on the wall builds the wall that suits the board best.
function bestWall(game: WallState, seat: WallSeat, options: readonly Border[]): Border {
  const walls = new Set(game.walls);
  const ranked = options
    .map((side) => ({
      side,
      value: outlook(game, seat.id, new Set(walls).add(side.edge), game.pieces, side.edge).value,
    }))
    .sort((a, b) => b.value - a.value);
  return required(ranked[0], 'first wall').side;
}

// The action a seat plays when its time runs out, or null when the rules leave it nothing to play and the turn passes.
function automated(game: WallState, seat: WallSeat): WallAction | null {
  if (game.phase === 'setup') {
    if (seat.bot || seat.ai) return placement(game, seat);
    const open = Array.from({ length: TOTAL }, (_, index) => index).filter(
      (cell) => !game.pieces.some((piece) => piece.cell === cell),
    );
    return { action: 'setup', kind: pick(game.rng, setupKinds(game)), cell: pick(game.rng, open) };
  }
  if (game.phase === 'wall') {
    const options = borders(new Set(game.walls), required(game.moved, 'moved pawn'));
    const planned = options.find((option) => option.edge === game.plan);
    return {
      action: 'wall',
      edge: (planned ?? (seat.ai ? bestWall(game, seat, options) : pick(game.rng, options))).edge,
    };
  }
  if (seat.bot || seat.ai) {
    const choice = scheme(game, seat);
    game.plan = choice.edge;
    return { action: 'move', ...choice.move };
  }
  const moves = choices(game, seat, new Set(game.walls), game.pieces);
  if (isClassic(game)) {
    // season 2: the time-out moves no pawn and breaks no wall: a random own pawn with an open side stays and a random
    // open wall follows (GAMES-14); a seat whose every pawn is walled in has nothing to play and passes the turn
    const stays = moves.filter((move) => move.from === move.to && !move.break);
    return stays.length ? { action: 'move', ...pick(game.rng, stays) } : null;
  }
  const free = moves.filter((move) => !move.break);
  return { action: 'move', ...pick(game.rng, free.length ? free : moves) };
}

function advanceBoard(game: WallState, now: Millis): void {
  while (game.dueAt !== null && now >= game.dueAt) {
    const seat = actor(game);
    const at = game.dueAt;
    if (!playing(game, seat)) {
      if (game.phase === 'setup') advanceSetup(game, at);
      else proceed(game, at, game.index + 1);
    } else if (play(game, seat.id, automated(game, seat), at) !== true) {
      proceed(game, at, game.index + 1);
    }
  }
}

function leaveBoard(game: WallState, id: string, now: Millis): void {
  const seat = game.seats.find((player) => player.id === id);
  if (!seat || seat.left || game.phase === 'finished') return;
  const acting = actor(game) === seat;
  seat.left = true;
  game.departed.push(id);
  game.pieces = game.pieces.filter((piece) => piece.id !== id);
  const map = territoryNow(game);
  if (map.entries.length <= 1) finish(game, map.entries);
  else if (!acting) return;
  else if (game.phase === 'setup') advanceSetup(game, now);
  else proceed(game, now, game.index + 1);
}

function create(
  options: WallOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): WallState {
  const rng = createRng(seed);
  const players = infos.map((info, index) => ({ ...info, id: seatId(index) }));
  const seats = shuffle(rng, players).map(
    ({ id, name, bot, botDifficulty, ai }, color): WallSeat => ({
      id,
      name,
      color,
      bot,
      ...(botDifficulty !== undefined && { botDifficulty }),
      ...(ai && { ai: true as const }),
      breaker: true,
      left: false,
    }),
  );
  const classic = (options.variant ?? options.matchVariant) === 'classic';
  const game: WallState = {
    rng,
    difficulty: options.botDifficulty ?? options.difficulty ?? 'normal',
    seats,
    walls: [],
    pieces: [],
    phase: 'setup',
    index: 0,
    turn: 1,
    turns: 0,
    moved: null,
    result: null,
    round: 1,
    duel: false,
    skipped: [],
    departed: [],
    standings: null,
    plan: null,
    setup: [...seats, ...seats.slice().reverse()].map((seat) => seat.id),
    dueAt: null,
    ...(classic && { variant: 'classic' as const }),
  };
  if (classic) layClassic(game);
  else if (seats.length === 2) {
    layDuel(game, required(seats[0], 'seat'), required(seats[1], 'seat'));
  }
  schedule(game, now);
  return game;
}

function view(game: WallState, viewer: Viewer): WallView {
  const selfId = viewer === 'spectator' ? null : seatId(viewer);
  const seat = game.phase === 'finished' ? null : actor(game);
  const mine = seat !== null && seat.id === selfId;
  const allowed = game.phase === 'setup' ? setupKinds(game) : [];
  const walls = new Set(game.walls);
  return {
    size: SIZE,
    turn: game.turn,
    phase: game.phase,
    round: game.round,
    duel: game.duel,
    survivor: game.survivor,
    activeId: seat?.id ?? null,
    seats: game.seats.map(({ id, name, color, bot, botDifficulty, ai, breaker, left }) => ({
      id,
      name,
      color,
      bot,
      botDifficulty,
      ...(ai && { ai }),
      breaker,
      left,
    })),
    pieces: game.pieces,
    walls: game.walls,
    dueAt: game.dueAt,
    setupKind: allowed.length === 1 ? (allowed[0] ?? null) : null,
    setupKinds: allowed,
    moves: mine && game.phase === 'move' ? choices(game, seat, walls, game.pieces) : [],
    borders:
      mine && game.phase === 'wall' ? borders(walls, required(game.moved, 'moved pawn')) : [],
    moved: game.moved,
    skipped: game.skipped,
    standings: game.standings,
    closing: game.closing ?? null,
    result: game.result,
    ...(game.variant && { variant: game.variant }),
  };
}

/** The room seat (the number `act` takes) whose AI turn is open, else null (ADMIN-3). */
export function aiActor(game: WallState): number | null {
  if (game.phase === 'finished') return null;
  const seat = actor(game);
  return seat.ai && playing(game, seat) ? Number(seat.id.slice(1)) : null;
}

export interface AiOption {
  id: string;
  text: string;
  actions: WallAction[];
}

const COLUMNS = 'abcdefg';
const cellName = (cell: number): string =>
  `${COLUMNS[cell % SIZE] ?? '?'}${String(Math.floor(cell / SIZE) + 1)}`;
const sideName = (from: number, to: number): string =>
  ({ [-SIZE]: 'north', [SIZE]: 'south', 1: 'east', [-1]: 'west' })[to - from] ?? 'side';
const kindName = (kind: Kind): string => (kind === 'circle' ? 'round' : 'square');

/**
 * Every option the AI seat in turn may choose, each as the actions to apply in order through `act`: a placement is
 * one action, a turn is a move and the wall its destination allows, breaks included. Ids are indexes in this list.
 */
export function aiOptions(game: WallState): AiOption[] {
  if (aiActor(game) === null) return [];
  const seat = actor(game);
  const list: Omit<AiOption, 'id'>[] = [];
  if (game.phase === 'setup') {
    const kinds = setupKinds(game);
    for (let cell = 0; cell < TOTAL; cell += 1) {
      if (game.pieces.some((piece) => piece.cell === cell)) continue;
      for (const kind of kinds) {
        list.push({
          text: `place ${kindName(kind)} pawn at ${cellName(cell)}`,
          actions: [{ action: 'setup', kind, cell }],
        });
      }
    }
  } else if (game.phase === 'move') {
    for (const move of choices(game, seat, new Set(game.walls), game.pieces)) {
      const base = new Set(game.walls);
      if (move.break) base.delete(move.break);
      const [a, b] = move.break ? move.break.split(':').map(Number) : [];
      const breaking = move.break ? `, break wall ${cellName(a ?? 0)}|${cellName(b ?? 0)}` : '';
      for (const side of borders(base, move.to)) {
        list.push({
          text: `${move.from === move.to ? `stay at ${cellName(move.from)}` : `move ${cellName(move.from)}→${cellName(move.to)}`}${breaking}, wall ${cellName(move.to)} ${sideName(side.from, side.to)}`,
          actions: [
            { action: 'move', ...move },
            { action: 'wall', edge: side.edge },
          ],
        });
      }
    }
  } else {
    for (const side of borders(new Set(game.walls), required(game.moved, 'moved pawn'))) {
      list.push({
        text: `wall ${cellName(side.from)} ${sideName(side.from, side.to)}`,
        actions: [{ action: 'wall', edge: side.edge }],
      });
    }
  }
  return list.map((option, id) => ({ id: String(id), ...option }));
}

/** The expert bot's actions for the seat in turn, read on a copy so the state and its RNG stay as they were. */
export function builtInActions(game: WallState): WallAction[] {
  if (game.phase === 'finished') return [];
  const copy = cloneState(game);
  const seat = actor(copy);
  seat.ai = true;
  const first = automated(copy, seat);
  if (first === null) return [];
  return first.action === 'move' ? [first, { action: 'wall', edge: copy.plan }] : [first];
}

/** What an AI seat is asked on its turn: the board as text with its counts, and the `expert` bot's best options. */
export interface AiQuestion {
  context: string;
  options: AiOption[];
}

// The `expert` roots, best first: the search's roots, or, on a table of more seats than the search reads (four
// classic seats), the `hard` reading with its replies in the same shape, deterministic and without a slack, so the
// expert move and the AI options still come from one reading and o1 is the move the expert plays (ADMIN-8).
function rootsOf(game: WallState, seat: WallSeat): SearchRoot[] {
  if (playingIds(game).length <= SEARCH_SEATS) return searchRoots(game, seat);
  const depth = required(LOOKAHEAD.hard, 'hard reading');
  const options = prospects(game, seat, new Set(game.walls), game.pieces).slice(
    0,
    depth.candidates,
  );
  for (const option of options) option.value = foresight(game, seat, option, depth);
  // a stable sort keeps the one-turn reading's order between equal values
  return options
    .sort((a, b) => b.value - a.value)
    .map(({ move, edge: wall, value }) => ({ move, edge: wall, visits: 1, mean: value }));
}

const SHORTLIST = 3;
// A move-turn option needs at least this share of the most visited root's visits (ADMIN-8).
const AI_SHORTLIST = { share: 0.5 };
const BOARD_RULES = [
  'Wall Go, 7x7 board. Columns a-g left to right, rows 1-7 top to bottom; north is up (row 1 side).',
  'Each turn you move ONE of your pawns, then build ONE wall on an open side of the cell it moved to. The move and the wall are one option.',
  'Square pawns (#) go 1 or 2 cells straight. Round pawns (o) go 1 cell, then may turn left or right for 1 more. Pawns cannot pass through walls or other pawns.',
  "The board ends when walls separate every player's pawns from every rival's. You score every cell of each closed area your pawns stand in; an area shared with a rival scores for no one if nobody can move there.",
  'Winning plan: keep your pawns in the largest area, build walls that close that area off with only your pawns inside, and build walls that squeeze rivals into small areas. A wall that leaves a gap a rival can walk through gains nothing.',
  'In the board below: Y = your pawn, R = rival pawn, o = round, # = square, | and --- are walls, the frame is the edge.',
].join('\n');
const CLASSIC_RULES = [
  'Wall Go (season 2 rules), 7x7 board. Columns a-g left to right, rows 1-7 top to bottom; north is up (row 1 side).',
  'Each turn you move ONE of your pawns 0, 1 or 2 cells (2 cells straight or with one turn, never through a pawn or a wall; 0 means it stays), then build ONE wall on an open side of the cell it ends on. The move and the wall are one option.',
  'With three or more players you may once break one wall beside one of your pawns before moving; that is part of the option.',
  "The board ends when walls separate every player's pawns from every rival's. You score every cell of each closed area only your pawns stand in; rivals stuck in one area score only the cells their pawns stand on.",
  'Winning plan: keep your pawns in the largest area, build walls that close that area off with only your pawns inside, and squeeze rivals into small areas.',
  'In the board below: Y = your pawn, R = rival pawn, o = pawn, | and --- are walls, the frame is the edge.',
].join('\n');
const SHORTLIST_GAP = 0.5; // how far below the best placement value an AI placement option may be (ADMIN-8)
const COUNTS_TEXT =
  'Each option lists what the board looks like right after it: "cells you reach first" counts the open cells your pawns can walk to in fewer steps than any rival pawn (your likely territory); "sealed" counts cells in closed areas only your pawns occupy.';
const KEEP_TEXT =
  'Keep o1 unless another option clearly wins more: it ends the board with you winning, or seals clearly more cells for you.';
// The guide for two playing seats and for three: o1 is the search's choice, and the counts cannot see the replies (ADMIN-8).
const RANKED_GUIDE = {
  two: `The options are the strongest found by a search that plays many turns ahead, listed strongest first: o1 is the search's choice. ${COUNTS_TEXT} Counts right after a move can mislead, because the rival answers next; the search has already read that answer. ${KEEP_TEXT}`,
  three: `The options are the strongest found by a search that plays many turns ahead (your move, then each rival's best reply in turn), listed strongest first: o1 is the search's choice. ${COUNTS_TEXT} Counts right after a move can mislead, because the rivals answer next; the search has already read those answers. ${KEEP_TEXT}`,
};

/** The seat's own value and its largest rival's, from values listed by `ids`. */
function versus(ids: readonly string[], id: string, values: readonly number[]): [number, number] {
  const mine = ids.indexOf(id);
  return [values[mine] ?? 0, Math.max(0, ...values.filter((_, index) => index !== mine))];
}

// Cells reached first and sealed cells for the seat and its largest rival, as the `expert` bot reads them.
function boardCounts(
  game: WallState,
  id: string,
): { near: [number, number]; sealed: [number, number]; contested: boolean } {
  const ids = playingIds(game);
  const map = territoryNow(game);
  const { counts } = influence(ids, map.open, game.pieces);
  return {
    near: versus(ids, id, counts),
    sealed: versus(
      map.entries.map((entry) => entry.id),
      id,
      map.entries.map((entry) => entry.points),
    ),
    contested: map.contested,
  };
}

// The board as text, in the cell names the options use: Y the seat's own pawns, R (R1, R2) the rivals', o round, # square.
function boardText(game: WallState, id: string): string {
  const rivals = playingIds(game).filter((other) => other !== id);
  const who = (owner: string): string =>
    owner === id ? 'Y' : rivals.length > 1 ? `R${String(rivals.indexOf(owner) + 1)}` : 'R';
  const walls = new Set(game.walls);
  const lines = ['     a   b   c   d   e   f   g', `   +${'---+'.repeat(SIZE)}`];
  for (let y = 0; y < SIZE; y += 1) {
    let row = `${String(y + 1).padStart(2)} |`;
    let under = '   +';
    for (let x = 0; x < SIZE; x += 1) {
      const cell = y * SIZE + x;
      const piece = game.pieces.find((pawn) => pawn.cell === cell);
      row += piece ? `${who(piece.id)}${piece.kind === 'circle' ? 'o' : '#'}`.padEnd(3) : ' . ';
      row += x === SIZE - 1 || walls.has(edge(cell, cell + 1)) ? '|' : ' ';
      under += `${y === SIZE - 1 || walls.has(edge(cell, cell + SIZE)) ? '---' : '   '}+`;
    }
    lines.push(row, under);
  }
  return lines.join('\n');
}

// The option's text with the board right after it, played on a copy through the engine's own rules (ADMIN-8).
function withResult(game: WallState, id: string, option: AiOption): AiOption {
  const copy = cloneState(game);
  for (const action of option.actions) play(copy, id, action, 0);
  const ranked =
    copy.phase === 'finished'
      ? required(copy.result, 'result').scores
      : copy.round !== game.round
        ? copy.standings
        : null;
  if (ranked) {
    const ids = playingIds(game);
    const board = ranked.filter((entry) => ids.includes(entry.id));
    const [mine, rival] = versus(
      board.map((entry) => entry.id),
      id,
      board.map((entry) => entry.points),
    );
    const won =
      copy.phase === 'finished'
        ? required(copy.result, 'result').winners.includes(id)
        : ranked[0]?.id === id;
    return {
      ...option,
      text: `${option.text} → board ends now, you ${String(mine)} vs rival ${String(rival)}: you ${won ? 'WIN' : 'LOSE'}`,
    };
  }
  const { near, sealed } = boardCounts(copy, id);
  return {
    ...option,
    text: `${option.text} → after it: cells you reach first ${String(near[0])} vs rival ${String(near[1])}; sealed you ${String(sealed[0])} vs rival ${String(sealed[1])}`,
  };
}

// The `expert` bot's best options among aiOptions, at most SHORTLIST, best first (ADMIN-8): on a turn the search's roots
// with at least AI_SHORTLIST.share of the first root's visits, in its rank order; in setup those within SHORTLIST_GAP of
// the best placement value.
function shortlist(game: WallState, seat: WallSeat, options: readonly AiOption[]): AiOption[] {
  if (game.phase === 'setup') {
    return options
      .map((option, index) => ({
        option,
        index,
        value: placementValue(game, seat, (option.actions[0] as { cell: number }).cell),
      }))
      .sort((a, b) => b.value - a.value || a.index - b.index)
      .filter((entry, _, sorted) => entry.value >= (sorted[0]?.value ?? 0) - SHORTLIST_GAP)
      .slice(0, SHORTLIST)
      .map((entry) => entry.option);
  }
  const same = (option: AiOption, { move, edge: wall }: { move: Move; edge: string }): boolean => {
    const [step, built] = option.actions as [Move, { edge: string }];
    return (
      step.from === move.from &&
      step.to === move.to &&
      (step.break ?? null) === (move.break ?? null) &&
      built.edge === wall
    );
  };
  // One search serves the list; its first root is the expert move, so o1 is builtInActions' move (GAMES-14).
  const roots = rootsOf(game, seat);
  const top = required(roots[0], 'first search root').visits;
  const listed = roots
    .slice(0, SHORTLIST)
    .filter((root) => root.visits > 0 && root.visits >= AI_SHORTLIST.share * top);
  // a turn with one legal move is not searched: its root has no visits and is offered alone
  return (listed.length ? listed : roots.slice(0, 1)).map((root) =>
    required(
      options.find((option) => same(option, root)),
      'ranked option',
    ),
  );
}

/**
 * The question for the AI seat in turn (ADMIN-8): a rules summary, the text board, the sealed and reached-first
 * counts and the phase, with the `expert` bot's best options of `aiOptions`, at most 3, best first (the search's roots
 * with at least half the top visits on a turn), each ending with what it leads to; the guide names o1 the search's choice.
 * Null outside a placement or move of an AI seat. Pure: the state and its RNG stay as they were.
 */
export function aiQuestion(game: WallState): AiQuestion | null {
  if (aiActor(game) === null || (game.phase !== 'setup' && game.phase !== 'move')) return null;
  const seat = actor(game);
  const { near, sealed, contested } = boardCounts(game, seat.id);
  const context = [
    `${isClassic(game) ? CLASSIC_RULES : BOARD_RULES}\n${playingIds(game).length > 2 ? RANKED_GUIDE.three : RANKED_GUIDE.two}`,
    boardText(game, seat.id),
    `Sealed territory now: you ${String(sealed[0])} cells, best rival ${String(sealed[1])} cells. ${contested ? 'Some area is still shared and open.' : 'No area is shared.'} Cells you reach first now: you ${String(near[0])}, rival ${String(near[1])}.\nPhase: ${game.phase === 'setup' ? 'placing pawns' : 'move and wall'}.`,
  ].join('\n\n');
  const options = shortlist(game, seat, aiOptions(game)).map((option) =>
    withResult(game, seat.id, option),
  );
  return { context, options };
}

const stepOf = (game: WallState): Step<WallState> => ({ state: game, deadline: game.dueAt });

const engine: GameEngine<WallState, WallAction, WallView, WallOptions> & {
  result(state: WallState): WallRoomResult | null;
} = {
  id: 'boundary',
  version: ENGINE_VERSION,
  create: (options, seed, seats, now) => stepOf(create(options, seed, seats, now)),
  act(state, seat: Seat, action, now) {
    const game = cloneState(state);
    const outcome = play(game, seatId(seat), action, now);
    if (outcome !== true) return { reason: outcome || UNAVAILABLE };
    return stepOf(game);
  },
  advance(state, now) {
    const game = cloneState(state);
    advanceBoard(game, now);
    return stepOf(game);
  },
  leave(state, seat, now) {
    const game = cloneState(state);
    leaveBoard(game, seatId(seat), now);
    return stepOf(game);
  },
  view,
  /**
   * The settled result by seat index: a winner takes the whole game, or half of it when a tied board
   * has several winners; everyone else the share of 100 their area covers (server.mjs finishWallBoard).
   */
  result(state) {
    const { result } = state;
    if (!result) return null;
    const share = state.survivor || result.winners.length === 1 ? 1 : 0.5;
    const pieces = state.seats.map((_, index) => result.pieces[seatId(index)] ?? 0);
    const scored = result.scores;
    return {
      scores: state.seats.map((_, index) => {
        const id = seatId(index);
        return result.winners.includes(id) ? share : (byId(scored, id)?.points ?? 0) / 100;
      }),
      messages: state.seats.map(
        (_, index) => `영역 ${String(byId(scored, seatId(index))?.points ?? 0)}칸`,
      ),
      pieces,
    };
  },
};

export default engine;
