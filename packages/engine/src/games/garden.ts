// Garden (GAMES-12): the stage Either Or opens after its fifth choice. A shared 114-cell park, a draft of one tile per
// seat, sealed choices six to eight, installations, placement and the pair shares. Ported from games/garden.mjs and
// public/garden-rules.js (ARCH-13). State is plain data, the RNG state included; seats are referred to by index.
//
// Garden is a stage, not a catalogue game: it has no registry entry. Either Or composes it, reads `result()` for the
// points each seat settled, and passes the seats' standing in `options.players`.

import { atLeast, atMost, botLevel, levelTable, type BotLevel } from '../bots.ts';
import { createRng, int, pick, shuffle, type RngState } from '../rng.ts';
import type { GameEngine, Millis, Seat, SeatInfo, Step, Viewer } from '../types.ts';
import { cloneState, nextAfter, seatId, UNAVAILABLE } from './shared/match.ts';
import { required } from './shared/required.ts';

export const ENGINE_VERSION = 1;

// ---- the park and the tiles (public/garden-rules.js) ----

export const PARK_WIDTH = 12;
export const PARK_HEIGHT = 10;

export interface TileCell {
  x: number;
  y: number;
  /** `@` the numbered cell, `#` turf, `o` a ring that lets a tree through. */
  mark: string;
  index: number;
}

// The park and the tile silhouettes are original to this table. A ring cell is a
// punched square of the tile: it stays part of the tile but lets a tree through.
const TILE_SHAPES: readonly { value: number; shape: readonly string[] }[] = [
  { value: 3, shape: ['@#', '#.'] },
  { value: 4, shape: ['@##', '..#'] },
  { value: 6, shape: ['##.', '.@#', '.##'] },
  { value: 7, shape: ['.#..', '###.', '.@##'] },
  { value: 9, shape: ['###', '#o#', '##@'] },
  { value: 11, shape: ['#####', '#o###', '..@#.'] },
  { value: 13, shape: ['.####', '##o##', '.##@#', '...#.'] },
];

export const GARDEN_TILES: readonly { value: number; cells: readonly TileCell[] }[] =
  TILE_SHAPES.map(({ value, shape }) => ({
    value,
    cells: shape
      .flatMap((row, y) =>
        Array.from(row, (mark, x) => ({ x, y, mark })).filter((cell) => cell.mark !== '.'),
      )
      .map((cell, index) => ({ ...cell, index })),
  }));

export const GARDEN_COLORS: readonly string[] = [
  '#9acc61',
  '#60b7a5',
  '#e0ab6c',
  '#a9a0dc',
  '#da8775',
  '#72a5d9',
  '#d9cc68',
  '#ce8eb2',
  '#a3c794',
  '#70c1d7',
  '#e8c496',
  '#b0c6ed',
  '#dfb1a7',
  '#9bc4ba',
  '#d2bde0',
  '#bad275',
];

export function parkCell(x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= PARK_WIDTH || y >= PARK_HEIGHT) return false;
  if (y === 0 && (x < 2 || x >= PARK_WIDTH - 2)) return false;
  return y !== PARK_HEIGHT - 1 || (x > 0 && x < PARK_WIDTH - 1);
}

export const cellKey = (x: number, y: number): number => y * PARK_WIDTH + x;

/** The show let nine of sixteen placements stand before the check bonus lapsed. */
export const gardenRivalLimit = (seats: number): number =>
  Math.max(1, Math.round((seats * 9) / 16));

export type Choice = 'stance' | 'alliance' | 'equipment';

export interface ChoiceText {
  number: number;
  title: string;
  options: { value: string; label: string; detail: string }[];
}

export function gardenChoices(rivalLimit = 9): Record<Choice, ChoiceText> {
  return {
    stance: {
      number: 6,
      title: '공격 또는 방어',
      options: [
        {
          value: 'attack',
          label: '공격',
          detail: '배치에 성공하면 타일 번호 승점이 두 배, 실패하면 승점 4점을 잃어요.',
        },
        {
          value: 'defend',
          label: '방어',
          detail:
            '내 타일에서 최대 두 칸을 잘라 낼 수 있어요. 두 칸은 붙어 있어야 하고, 숫자 칸은 못 자르며, 가운데에 빈칸이 생기거나 두 조각이 되면 안 돼요.',
        },
      ],
    },
    alliance: {
      number: 7,
      title: '상생 또는 견제',
      options: [
        {
          value: 'pair',
          label: '상생',
          detail:
            '두 명이 팀이 되어 두 타일이 맞닿은 칸의 변 하나마다 추가 승점 1점. 나누는 몫은 둘이 정해요.',
        },
        {
          value: 'rival',
          label: '견제',
          detail: `나를 포함해 배치에 성공한 사람이 ${String(rivalLimit)}명 이하면 승점 5점을 더 받아요.`,
        },
      ],
    },
    equipment: {
      number: 8,
      title: '가로수 또는 맨홀',
      options: [
        {
          value: 'tree',
          label: '가로수',
          detail: '가로수 1개를 놓아요. 가로수 위에는 구멍 뚫린 타일 칸만 올 수 있어요.',
        },
        {
          value: 'manholes',
          label: '맨홀',
          detail:
            '+1 맨홀과 −1 맨홀을 한 칸씩 놓아요. 잔디로 덮은 사람은 +1마다 1점을 얻고 −1마다 1점을 잃어요.',
        },
      ],
    },
  };
}

export const GARDEN_CHOICES = gardenChoices();
export const GARDEN_FEATURE_NAMES: Readonly<Record<string, string>> = {
  plus: '+1 맨홀',
  minus: '−1 맨홀',
  tree: '가로수',
};

export function tileFootprint(
  value: number,
  rotation: number,
  trim: readonly number[] = [],
): TileCell[] {
  let cells: readonly TileCell[] = required(
    GARDEN_TILES.find((tile) => tile.value === value),
    'tile',
  ).cells;
  for (let step = 0; step < rotation; step += 1) {
    const bottom = Math.max(...cells.map((cell) => cell.y));
    cells = cells.map((cell) => ({ ...cell, x: bottom - cell.y, y: cell.x }));
  }
  return trim.length ? cells.filter((cell) => !trim.includes(cell.index)) : [...cells];
}

const beside = (a: { x: number; y: number }, b: { x: number; y: number }): boolean =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;

/**
 * A cut may take up to two touching squares, never the numbered one, and must leave
 * one connected lawn without an enclosed gap.
 */
export function validGardenTrim(tile: number, trim: unknown): trim is number[] {
  if (!Array.isArray(trim) || trim.length > 2 || new Set(trim).size !== trim.length) return false;
  if (!trim.length) return true;
  const cells = tileFootprint(tile, 0);
  const cut = (trim as unknown[]).map((index) =>
    cells.find((cell) => cell.index === index && cell.mark !== '@'),
  );
  const cutCells = cut.filter((cell): cell is TileCell => cell !== undefined);
  if (cutCells.length !== cut.length) return false;
  const [firstCut, secondCut] = cutCells;
  if (firstCut && secondCut && !beside(firstCut, secondCut)) return false;
  const kept = cells.filter((cell) => !trim.includes(cell.index));
  const lawn = kept.filter((cell) => cell.mark !== 'o');
  const start = lawn.pop();
  const linked = start ? [start] : [];
  for (const current of linked) {
    for (let j = lawn.length - 1; j >= 0; j -= 1) {
      if (beside(current, required(lawn[j], 'cell'))) {
        linked.push(...lawn.splice(j, 1));
      }
    }
  }
  if (lawn.length) return false;
  const solid = new Set(kept.map((cell) => `${String(cell.x)},${String(cell.y)}`));
  const width = Math.max(...cells.map((cell) => cell.x)) + 1;
  const height = Math.max(...cells.map((cell) => cell.y)) + 1;
  const open = new Set(['-1,-1']);
  const queue: [number, number][] = [[-1, -1]];
  for (const [x, y] of queue) {
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const key = `${String(x + dx)},${String(y + dy)}`;
      if (
        x + dx < -1 ||
        y + dy < -1 ||
        x + dx > width ||
        y + dy > height ||
        solid.has(key) ||
        open.has(key)
      ) {
        continue;
      }
      open.add(key);
      queue.push([x + dx, y + dy]);
    }
  }
  return cutCells.every((cell) => open.has(`${String(cell.x)},${String(cell.y)}`));
}

export interface Feature {
  x: number;
  y: number;
  kind: 'plus' | 'minus' | 'tree';
  id: string;
}

export interface Placement {
  id: string;
  tile: number;
  rotation: number;
  x: number;
  y: number;
  trim: number[];
  color: number;
}

export type Terrain = Map<number, string>;

export function gardenTerrain(
  features: readonly { x: number; y: number; kind: string }[],
  placements: readonly Pick<Placement, 'tile' | 'rotation' | 'x' | 'y' | 'trim'>[],
): Terrain {
  const terrain: Terrain = new Map(
    features.map((feature) => [cellKey(feature.x, feature.y), feature.kind]),
  );
  for (const piece of placements) {
    for (const cell of tileFootprint(piece.tile, piece.rotation, piece.trim)) {
      terrain.set(cellKey(piece.x + cell.x, piece.y + cell.y), cell.mark === 'o' ? 'ring' : 'turf');
    }
  }
  return terrain;
}

export function gardenFeatureAllowed(x: unknown, y: unknown, terrain: Terrain): boolean {
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    parkCell(x as number, y as number) &&
    !terrain.has(cellKey(x as number, y as number))
  );
}

export interface PlacementCheck {
  cells: { x: number; y: number; mark: string; blocked: boolean }[];
  valid: boolean;
  bonus: number;
  points: number;
}

export function gardenPlacement(
  tile: number,
  rotation: number,
  x: number,
  y: number,
  terrain: Terrain,
  trim: readonly number[] = [],
): PlacementCheck {
  let bonus = 0;
  const cells = tileFootprint(tile, rotation, trim).map((cell) => {
    const column = x + cell.x;
    const row = y + cell.y;
    const inside = parkCell(column, row);
    const ground = inside ? terrain.get(cellKey(column, row)) : undefined;
    const blocked =
      !inside || ground === 'turf' || ground === 'ring' || (cell.mark !== 'o' && ground === 'tree');
    if (cell.mark !== 'o' && (ground === 'plus' || ground === 'minus')) {
      bonus += ground === 'plus' ? 1 : -1;
    }
    return { x: column, y: row, mark: cell.mark, blocked };
  });
  return { cells, valid: cells.every((cell) => !cell.blocked), bonus, points: tile + bonus };
}

/** Every square edge shared by two placed tiles, counted once. */
export function tileContact(
  first: Pick<Placement, 'tile' | 'rotation' | 'x' | 'y' | 'trim'> | undefined,
  second: Pick<Placement, 'tile' | 'rotation' | 'x' | 'y' | 'trim'> | undefined,
): number {
  if (!first || !second) return 0;
  const squares = (piece: Pick<Placement, 'tile' | 'rotation' | 'x' | 'y' | 'trim'>) =>
    tileFootprint(piece.tile, piece.rotation, piece.trim).map(
      (cell) => [piece.x + cell.x, piece.y + cell.y] as const,
    );
  const other = new Set(squares(second).map(([x, y]) => `${String(x)},${String(y)}`));
  let edges = 0;
  for (const [x, y] of squares(first)) {
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      if (other.has(`${String(x + dx)},${String(y + dy)}`)) edges += 1;
    }
  }
  return edges;
}

// ---- the stage (games/garden.mjs) ----

export type Phase =
  | 'choose'
  | 'stance'
  | 'alliance'
  | 'pairing'
  | 'equipment'
  | 'install'
  | 'place'
  | 'share'
  | 'finished';
type Timed = Exclude<Phase, 'finished'>;

const HUMAN_TIME: Readonly<Record<Timed, number>> = {
  choose: 90000,
  stance: 60000,
  alliance: 60000,
  pairing: 60000,
  equipment: 60000,
  install: 90000,
  place: 150000,
  share: 45000,
};
const BOT_TIME = levelTable({ beginner: 1500, easy: 1100, normal: 850, hard: 650, expert: 450 });
// Tiles a bot drafts from, by level (null: any tile). No level reads another seat's stance.
// A beginner reaches for the biggest numbers, which place last and rarely find room. Hard keeps the mid tiles.
// Expert reads the public draft and takes the least drafted of the tiles that attack for the most and still find room.
const TILE_POOL = levelTable<readonly number[] | null>({
  beginner: [9, 11, 13],
  easy: null,
  normal: null,
  hard: [4, 6, 7, 9],
  expert: [7, 6, 4],
});
// A four-seat park has more space per player. GAMES-20 calibrates its draft pool and the largest tile each level attacks with.
const FOUR_SEAT_TILE_POOL = levelTable<readonly number[] | null>({
  beginner: null,
  easy: null,
  normal: [9, 11, 13],
  hard: [11, 13],
  expert: [13],
});
const FOUR_SEAT_ATTACK_UP_TO = levelTable({
  beginner: 7,
  easy: 9,
  normal: 13,
  hard: 13,
  expert: 13,
});
const ATTACK_UP_TO = 7;
const ATTACK_FAILURE = -4;
const RIVAL_BONUS = 5;

/** Choices 6-8 are sealed by everyone at once; the other steps go seat by seat. */
const TOGETHER: ReadonlySet<Phase> = new Set<Phase>(['stance', 'alliance', 'pairing', 'equipment']);
const FALLBACK = { stance: 'defend', alliance: 'rival', equipment: 'tree' } as const;

export type Move = Record<string, unknown>;

export interface GardenSeat {
  id: string;
  name: string;
  bot: boolean;
  botDifficulty?: BotLevel;
  color: number;
  tile: number | null;
  points: number;
  status: 'placed' | 'passed' | null;
  priority: number;
  informed?: boolean;
  seriesScore: number;
  stance?: string;
  alliance?: string;
  equipment?: string;
  proposal?: string;
  partner?: string;
  left?: boolean;
}

export interface GardenPair {
  first: number;
  second: number;
  points: number;
  offer: number | null;
  settled?: boolean;
}

export interface GardenEvent {
  turn: number;
  phase: Phase;
  id: string;
  action: unknown;
  tile: number | null;
  points: number;
  timedOut: boolean;
}

export interface GardenState {
  seats: GardenSeat[];
  rng: RngState;
  botDifficulty?: BotLevel;
  features: Feature[];
  placements: Placement[];
  pairs: GardenPair[];
  rivalLimit: number;
  phase: Phase;
  /** Seat indices in the order the current step goes through them. */
  order: number[];
  draftOrder: number[];
  turn: number;
  index: number;
  events: GardenEvent[];
  startAt: number;
  dueAt: number | null;
  /** The installations still to come, in order. */
  install?: { seat: number; kind: Feature['kind'] }[];
  /** Indices into `pairs` of the pairs that have points to split. */
  shares?: number[];
  rivalBonus?: boolean;
}

export interface GardenOptions {
  botDifficulty?: BotLevel;
  /** What Either Or knows of each seat, by seat index: its cube priority, earlier game scores and information. */
  players?: { priority?: number; gameScores?: number[]; informed?: boolean }[];
}

export interface GardenResult {
  /** The points each seat settled in the stage, keyed by seat id. */
  points: Record<string, number>;
}

export interface GardenView {
  phase: Phase;
  turn: number;
  order: string[];
  pending: string[];
  features: Feature[];
  placements: Placement[];
  dueAt: number | null;
  rivalLimit: number;
  activeId: string | null;
  events: GardenEvent[];
  seats: Record<string, unknown>[];
  rivalBonus?: boolean;
  feature?: string;
  featureName?: string;
  share?: { points: number; offer: number | null; recipient: string; proposer: string };
}

const seatAt = (game: GardenState, index: number): GardenSeat =>
  required(game.seats[index], 'seat');
const indexOf = (game: GardenState, id: unknown): number =>
  game.seats.findIndex((seat) => seat.id === id);

const occupied = (game: GardenState): number[] =>
  game.draftOrder.filter((i) => !seatAt(game, i).left);
const tileOrder = (game: GardenState): number[] =>
  occupied(game).sort(
    (a, b) =>
      (seatAt(game, a).tile ?? 0) - (seatAt(game, b).tile ?? 0) ||
      seatAt(game, a).priority - seatAt(game, b).priority,
  );
const wait = (game: GardenState, seat: GardenSeat): number =>
  BOT_TIME[botLevel(seat, game.botDifficulty)];

function actor(game: GardenState): number | undefined {
  return TOGETHER.has(game.phase) ? undefined : game.order[game.index];
}

function pending(game: GardenState): number[] {
  if (!TOGETHER.has(game.phase)) {
    const current = actor(game);
    return current === undefined ? [] : [current];
  }
  if (game.phase !== 'pairing') {
    return occupied(game).filter((i) => seatAt(game, i)[game.phase as Choice] === undefined);
  }
  const single = occupied(game).filter((i) => {
    const seat = seatAt(game, i);
    return seat.alliance === 'pair' && !seat.partner;
  });
  return single.length > 1 ? single : [];
}

function schedule(game: GardenState, now: Millis): void {
  game.startAt = now;
  const current = actor(game);
  if (TOGETHER.has(game.phase)) {
    game.dueAt = now + HUMAN_TIME[game.phase as Timed];
  } else if (current === undefined) {
    game.dueAt = null;
  } else {
    const seat = seatAt(game, current);
    game.dueAt =
      now + (seat.left ? 0 : seat.bot ? wait(game, seat) : HUMAN_TIME[game.phase as Timed]);
  }
}

function enter(game: GardenState, phase: Phase, order: number[]): void {
  game.phase = phase;
  game.order = order;
  game.index = 0;
}

function joinPair(game: GardenState, a: number, b: number): void {
  const [first, second] = [a, b].sort(
    (x, y) => seatAt(game, x).priority - seatAt(game, y).priority,
  ) as [number, number];
  seatAt(game, first).partner = seatAt(game, second).id;
  seatAt(game, second).partner = seatAt(game, first).id;
  game.pairs.push({ first, second, points: 0, offer: null });
  const ids = [seatAt(game, first).id, seatAt(game, second).id];
  for (const seat of game.seats) {
    if (seat.proposal !== undefined && ids.includes(seat.proposal)) delete seat.proposal;
  }
}

/** Two partners left over have nobody else to ask, so they are paired on the spot. */
function lastPair(game: GardenState): void {
  const single = occupied(game).filter((i) => {
    const seat = seatAt(game, i);
    return seat.alliance === 'pair' && !seat.partner;
  });
  if (single.length === 2) joinPair(game, required(single[0], 'seat'), required(single[1], 'seat'));
}

function setupInstall(game: GardenState): void {
  const ordered = tileOrder(game);
  const install: NonNullable<GardenState['install']> = [
    ...ordered
      .filter((i) => seatAt(game, i).equipment === 'manholes')
      .flatMap((seat) => [
        { seat, kind: 'plus' as const },
        { seat, kind: 'minus' as const },
      ]),
    ...ordered
      .filter((i) => seatAt(game, i).equipment === 'tree')
      .map((seat) => ({ seat, kind: 'tree' as const })),
  ];
  game.install = install;
  if (install.length)
    enter(
      game,
      'install',
      install.map((item) => item.seat),
    );
  else enter(game, 'place', ordered);
}

const piece = (game: GardenState, seat: GardenSeat): Placement | undefined =>
  game.placements.find((placed) => placed.id === seat.id);

function settlePlanting(game: GardenState): void {
  const placed = game.seats.filter((seat) => seat.status === 'placed');
  game.rivalBonus = placed.length <= game.rivalLimit;
  if (game.rivalBonus) {
    for (const seat of placed) if (seat.alliance === 'rival') seat.points += RIVAL_BONUS;
  }
  for (const pair of game.pairs) {
    pair.points = tileContact(
      piece(game, seatAt(game, pair.first)),
      piece(game, seatAt(game, pair.second)),
    );
  }
  game.shares = game.pairs.flatMap((pair, index) => (pair.points > 0 ? [index] : []));
  if (game.shares.length) {
    enter(
      game,
      'share',
      game.shares.flatMap((index) => {
        const pair = required(game.pairs[index], 'pair');
        return [pair.first, pair.second];
      }),
    );
  } else enter(game, 'finished', []);
}

/** The pair whose share is being settled at the current step. */
function sharePair(game: GardenState): GardenPair {
  return required(game.pairs[required(game.shares?.[Math.floor(game.index / 2)], 'share')], 'pair');
}

function splitShare(game: GardenState, pair: GardenPair, offer?: number): void {
  if (pair.settled) return;
  const second = offer ?? Math.ceil(pair.points / 2);
  pair.settled = true;
  seatAt(game, pair.first).points += pair.points - second;
  seatAt(game, pair.second).points += second;
}

/** Runs once the current step has nobody left to wait for. */
function closeStep(game: GardenState, now: Millis): void {
  const seats = occupied(game);
  switch (game.phase) {
    case 'choose':
      enter(game, 'stance', seats);
      break;
    case 'stance':
      enter(game, 'alliance', seats);
      break;
    case 'alliance':
      enter(game, 'pairing', seats);
      lastPair(game);
      break;
    case 'pairing': {
      const single = tileOrder(game).filter((i) => {
        const seat = seatAt(game, i);
        return seat.alliance === 'pair' && !seat.partner;
      });
      for (let index = 0; index + 1 < single.length; index += 2) {
        joinPair(game, required(single[index], 'seat'), required(single[index + 1], 'seat'));
      }
      enter(game, 'equipment', seats);
      break;
    }
    case 'equipment':
      setupInstall(game);
      break;
    case 'install':
      enter(game, 'place', tileOrder(game));
      break;
    case 'place':
      settlePlanting(game);
      break;
    case 'share':
      enter(game, 'finished', []);
      break;
    case 'finished':
      break;
  }
  if (game.phase === 'pairing' && !pending(game).length) {
    closeStep(game, now);
    return;
  }
  if (!game.order.length && game.phase !== 'finished') enter(game, 'finished', []);
  game.turn += 1;
  schedule(game, now);
}

function nextSeat(game: GardenState, now: Millis): void {
  game.index += 1;
  if (game.index >= game.order.length) {
    closeStep(game, now);
    return;
  }
  game.turn += 1;
  schedule(game, now);
}

const isChoice = (phase: Phase): phase is Choice =>
  phase === 'stance' || phase === 'alliance' || phase === 'equipment';

/** True when accepted, else the reason worded for the player ('' for the generic refusal). */
function play(
  game: GardenState,
  id: string,
  move: unknown,
  now: Millis,
  timedOut = false,
): true | string {
  const index = indexOf(game, id);
  const seat = game.seats[index];
  if (!seat || seat.left || !move || typeof move !== 'object' || game.phase === 'finished') {
    return '';
  }
  const mv = move as Move;
  const action = mv.action;
  const record = (): void => {
    game.events.push({
      turn: game.turn,
      phase: game.phase,
      id: seat.id,
      action,
      tile: seat.tile,
      points: seat.points,
      timedOut,
    });
  };
  if (TOGETHER.has(game.phase)) {
    if (!pending(game).includes(index)) return '';
    if (game.phase === 'pairing') {
      const target = pending(game).find(
        (other) => seatAt(game, other).id === mv.target && other !== index,
      );
      if (action !== 'propose' || target === undefined) {
        return '아직 짝이 정해지지 않은 다른 참가자를 골라 주세요.';
      }
      seat.proposal = seatAt(game, target).id;
      if (seatAt(game, target).proposal === seat.id) {
        joinPair(game, index, target);
        lastPair(game);
      }
    } else if (isChoice(game.phase)) {
      const known = GARDEN_CHOICES[game.phase].options.some(({ value }) => value === mv.value);
      if (action !== 'decide' || !known) return '';
      seat[game.phase] = mv.value as string;
    }
    record();
    if (!pending(game).length) closeStep(game, now);
    return true;
  }
  if (actor(game) !== index) return '내 차례가 되면 공원에 놓을 수 있어요.';
  switch (game.phase) {
    case 'choose':
      if (action !== 'choose' || !GARDEN_TILES.some((tile) => tile.value === mv.tile)) return '';
      seat.tile = mv.tile as number;
      break;
    case 'install': {
      if (action === 'skip-install' && timedOut) break;
      if (
        action !== 'install' ||
        !gardenFeatureAllowed(mv.x, mv.y, gardenTerrain(game.features, game.placements))
      ) {
        return '시설물을 설치할 수 있는 빈 칸을 골라 주세요.';
      }
      game.features.push({
        x: mv.x as number,
        y: mv.y as number,
        kind: required(game.install?.[game.index], 'installation').kind,
        id: seat.id,
      });
      break;
    }
    case 'place': {
      if (action === 'pass') {
        seat.status = 'passed';
        seat.points = seat.stance === 'attack' ? ATTACK_FAILURE : 0;
        break;
      }
      const { x, y, rotation } = mv;
      const trim = mv.trim === undefined ? [] : mv.trim;
      if (
        action !== 'place' ||
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        !Number.isInteger(rotation) ||
        (rotation as number) < 0 ||
        (rotation as number) > 3 ||
        (x as number) < -5 ||
        (y as number) < -5 ||
        (x as number) >= PARK_WIDTH ||
        (y as number) >= PARK_HEIGHT ||
        !validGardenTrim(required(seat.tile, 'tile'), trim) ||
        (trim.length > 0 && seat.stance !== 'defend')
      ) {
        return '';
      }
      const tile = required(seat.tile, 'tile');
      const placement = gardenPlacement(
        tile,
        rotation as number,
        x as number,
        y as number,
        gardenTerrain(game.features, game.placements),
        trim,
      );
      if (!placement.valid) {
        return '잔디가 판 밖으로 나가거나 다른 잔디 또는 시설물과 겹치지 않는 위치에 놓아 주세요.';
      }
      seat.points = tile * (seat.stance === 'attack' ? 2 : 1) + placement.bonus;
      seat.status = 'placed';
      game.placements.push({
        id: seat.id,
        tile,
        rotation: rotation as number,
        x: x as number,
        y: y as number,
        trim,
        color: seat.color,
      });
      break;
    }
    case 'share': {
      const pair = sharePair(game);
      if (game.index % 2 === 0) {
        const points = mv.points;
        if (
          action !== 'share-offer' ||
          !Number.isInteger(points) ||
          (points as number) < 0 ||
          (points as number) > pair.points
        ) {
          return `나눌 점수는 0~${String(pair.points)}점 사이의 정수로 입력해 주세요.`;
        }
        pair.offer = points as number;
      } else {
        if (action !== 'share-accept' && action !== 'share-even') return '';
        splitShare(
          game,
          pair,
          action === 'share-accept' && pair.offer !== null ? pair.offer : undefined,
        );
      }
      break;
    }
    default:
      return '';
  }
  record();
  nextSeat(game, now);
  return true;
}

function leaveStage(game: GardenState, index: number, now: Millis): void {
  const seat = game.seats[index];
  if (!seat || seat.left || game.phase === 'finished') return;
  const acting = actor(game) === index;
  seat.left = true;
  if (TOGETHER.has(game.phase)) {
    if (game.phase === 'pairing') lastPair(game);
    if (!pending(game).length) closeStep(game, now);
  } else if (acting) {
    if (game.phase === 'share') splitShare(game, sharePair(game));
    nextSeat(game, now);
  }
}

// ---- computer seats ----

interface Candidate {
  action: 'place';
  x: number;
  y: number;
  rotation: number;
  trim: number[];
  cells: PlacementCheck['cells'];
  valid: boolean;
  bonus: number;
  points: number;
}

function legalMoves(tile: number, terrain: Terrain, trim: number[] = []): Candidate[] {
  const moves: Candidate[] = [];
  for (let rotation = 0; rotation < 4; rotation += 1) {
    for (let y = -2; y < PARK_HEIGHT; y += 1) {
      for (let x = -2; x < PARK_WIDTH; x += 1) {
        const result = gardenPlacement(tile, rotation, x, y, terrain, trim);
        if (result.valid) moves.push({ action: 'place', x, y, rotation, trim, ...result });
      }
    }
  }
  return moves;
}

function trims(tile: number): number[][][] {
  const cells = tileFootprint(tile, 0);
  const one = cells.map((cell) => [cell.index]);
  const two = cells.flatMap((a) =>
    cells.filter((b) => b.index > a.index).map((b) => [a.index, b.index]),
  );
  return [one, two].map((list) => list.filter((trim) => validGardenTrim(tile, trim)));
}

// Drafted tiles are public (the view keeps `seat.tile`), so this reads nothing private.
function leastDrafted(game: GardenState, tiles: readonly number[]): number {
  const taken = (tile: number): number => game.seats.filter((seat) => seat.tile === tile).length;
  return tiles.reduce((best, tile) => (taken(tile) < taken(best) ? tile : best));
}

function automaticMove(game: GardenState, index: number): Move | undefined {
  const seat = seatAt(game, index);
  const level = botLevel(seat, game.botDifficulty);
  const fourSeats = game.seats.length === 4;
  const tile = seat.tile ?? 0;
  switch (game.phase) {
    case 'choose': {
      if (!seat.bot) return { action: 'choose', tile: 3 };
      const smallDraft = fourSeats ? FOUR_SEAT_TILE_POOL[level] : null;
      if (smallDraft) return { action: 'choose', tile: pick(game.rng, smallDraft) };
      return {
        action: 'choose',
        tile:
          level === 'expert'
            ? leastDrafted(game, required(TILE_POOL.expert, 'pool'))
            : pick(game.rng, TILE_POOL[level] ?? GARDEN_TILES.map((entry) => entry.value)),
      };
    }
    case 'stance':
      return {
        action: 'decide',
        value:
          seat.bot && tile <= (fourSeats ? FOUR_SEAT_ATTACK_UP_TO[level] : ATTACK_UP_TO)
            ? 'attack'
            : FALLBACK.stance,
      };
    case 'alliance':
      return {
        action: 'decide',
        value: seat.bot && int(game.rng, 0, 1) ? 'pair' : FALLBACK.alliance,
      };
    case 'equipment':
      return {
        action: 'decide',
        value: seat.bot && int(game.rng, 0, 2) ? 'manholes' : FALLBACK.equipment,
      };
    case 'pairing': {
      if (!seat.bot) return undefined;
      const single = pending(game).filter((other) => other !== index);
      const asked = single
        .filter((other) => seatAt(game, other).proposal === seat.id)
        .sort((a, b) => Number(seatAt(game, a).bot) - Number(seatAt(game, b).bot))[0];
      if (asked !== undefined) return { action: 'propose', target: seatAt(game, asked).id };
      if (single.some((other) => seatAt(game, other).id === seat.proposal)) return undefined;
      const order = tileOrder(game);
      const place = order.indexOf(index);
      const free = single.filter(
        (other) =>
          !single.some(
            (third) => seatAt(game, third).id === seatAt(game, other).proposal && third !== index,
          ),
      );
      const near = (free.length ? free : single).sort(
        (a, b) => Math.abs(order.indexOf(a) - place) - Math.abs(order.indexOf(b) - place),
      )[0];
      return near === undefined ? undefined : { action: 'propose', target: seatAt(game, near).id };
    }
    case 'install': {
      if (!seat.bot) return { action: 'skip-install' };
      const terrain = gardenTerrain(game.features, game.placements);
      const open = Array.from({ length: PARK_WIDTH * PARK_HEIGHT }, (_, cell) => ({
        x: cell % PARK_WIDTH,
        y: Math.floor(cell / PARK_WIDTH),
      })).filter(({ x, y }) => gardenFeatureAllowed(x, y, terrain));
      return open.length
        ? { action: 'install', ...pick(game.rng, open) }
        : { action: 'skip-install' };
    }
    case 'place': {
      if (!seat.bot) return { action: 'pass' };
      const terrain = gardenTerrain(game.features, game.placements);
      let moves = legalMoves(tile, terrain);
      if (seat.stance === 'defend' && atLeast(level, 'normal')) {
        for (const list of trims(tile)) {
          if (!moves.length) moves = list.flatMap((trim) => legalMoves(tile, terrain, trim));
        }
      }
      if (!moves.length) return { action: 'pass' };
      if (atMost(level, 'easy')) return { ...pick(game.rng, moves) };
      const partnerIndex = seat.partner === undefined ? -1 : indexOf(game, seat.partner);
      const partner = partnerIndex < 0 ? undefined : piece(game, seatAt(game, partnerIndex));
      const worth = (move: Candidate): number =>
        move.bonus + tileContact({ ...move, tile }, partner);
      const best = Math.max(...moves.map(worth));
      return {
        ...pick(
          game.rng,
          moves.filter((move) => worth(move) === best),
        ),
      };
    }
    case 'share': {
      const pair = sharePair(game);
      return game.index % 2 === 0
        ? { action: 'share-offer', points: Math.ceil(pair.points / 2) }
        : { action: 'share-even' };
    }
    case 'finished':
      return undefined;
  }
}

function advanceStage(game: GardenState, now: Millis): void {
  for (let guard = 0; guard < 600 && game.phase !== 'finished'; guard += 1) {
    const turn = game.turn;
    if (TOGETHER.has(game.phase)) {
      for (const index of pending(game)) {
        const seat = seatAt(game, index);
        const at = seat.bot ? game.startAt + wait(game, seat) : (game.dueAt ?? game.startAt);
        if (now < at || game.turn !== turn) continue;
        const move = automaticMove(game, index);
        if (move) play(game, seat.id, move, at, !seat.bot);
      }
      if (game.turn === turn && game.dueAt !== null && now >= game.dueAt)
        closeStep(game, game.dueAt);
    } else if (game.dueAt !== null && now >= game.dueAt) {
      const due = game.dueAt;
      const current = required(actor(game), 'actor');
      const seat = seatAt(game, current);
      if (seat.left) {
        if (game.phase === 'share') splitShare(game, sharePair(game));
        nextSeat(game, due);
      } else if (play(game, seat.id, automaticMove(game, current), due, !seat.bot) !== true) {
        nextSeat(game, due);
      }
    }
    if (game.turn === turn) break;
  }
}

// ---- the engine contract ----

function create(
  options: GardenOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): GardenState {
  const rng = createRng(seed);
  const seats = infos.map(({ name, bot, botDifficulty }, color): GardenSeat => {
    const known = options.players?.[color];
    return {
      id: seatId(color),
      name,
      bot,
      ...(botDifficulty !== undefined && { botDifficulty }),
      color,
      tile: null,
      points: 0,
      status: null,
      priority: known?.priority ?? Number.NaN,
      ...(known?.informed !== undefined && { informed: known.informed }),
      seriesScore: (known?.gameScores ?? []).reduce((sum, score) => sum + score, 0),
    };
  });
  if (!seats.every((seat) => Number.isInteger(seat.priority))) {
    shuffle(
      rng,
      seats.map((_, index) => index),
    ).forEach((seatIndex, position) => {
      required(seats[seatIndex], 'seat').priority = position + 1;
    });
  }
  const draftOrder = seats
    .map((_, index) => index)
    .sort(
      (a, b) =>
        required(seats[a], 'seat').seriesScore - required(seats[b], 'seat').seriesScore ||
        required(seats[a], 'seat').priority - required(seats[b], 'seat').priority,
    );
  const game: GardenState = {
    seats,
    rng,
    ...(options.botDifficulty !== undefined && { botDifficulty: options.botDifficulty }),
    features: [],
    placements: [],
    pairs: [],
    rivalLimit: gardenRivalLimit(seats.length),
    phase: 'choose',
    order: draftOrder,
    draftOrder,
    turn: 1,
    index: 0,
    events: [],
    startAt: now,
    dueAt: null,
  };
  schedule(game, now);
  return game;
}

function view(game: GardenState, viewer: Viewer): GardenView {
  const self = viewer === 'spectator' ? null : seatId(viewer);
  const { phase, turn, features, placements, dueAt, rivalLimit } = game;
  const current = actor(game);
  const waiting = pending(game).map((index) => seatAt(game, index).id);
  const pair = phase === 'share' ? sharePair(game) : undefined;
  const feature =
    phase === 'install' ? required(game.install?.[game.index], 'installation').kind : undefined;
  const activeId =
    current !== undefined
      ? seatAt(game, current).id
      : self !== null && waiting.includes(self)
        ? self
        : null;
  return {
    phase,
    turn,
    order: [...new Set(game.order.map((index) => seatAt(game, index).id))],
    pending: waiting,
    features,
    placements,
    dueAt,
    rivalLimit,
    activeId,
    events: game.events.slice(-12),
    seats: game.seats.map(
      ({ stance, alliance, equipment, informed, proposal, partner, ...seat }) => ({
        ...seat,
        ...(partner && { partner }),
        ...(phase === 'pairing' && alliance === 'pair' && { pairing: true }),
        ...(seat.id === self && { stance, alliance, equipment, informed, proposal }),
        ...(phase === 'pairing' && self !== null && proposal === self && { asksMe: true }),
      }),
    ),
    ...(game.rivalBonus !== undefined && { rivalBonus: game.rivalBonus }),
    ...(feature && { feature, featureName: GARDEN_FEATURE_NAMES[feature] }),
    ...(pair && {
      share: {
        points: pair.points,
        offer: pair.offer,
        recipient: seatAt(game, pair.second).id,
        proposer: seatAt(game, pair.first).id,
      },
    }),
  };
}

/** The earliest time `advance` must run: the step's limit or a computer seat's move. */
function stepOf(game: GardenState, now: Millis): Step<GardenState> {
  if (game.phase === 'finished') return { state: game, deadline: null };
  const wakes = TOGETHER.has(game.phase)
    ? pending(game)
        .map((index) => seatAt(game, index))
        .filter((seat) => seat.bot)
        .map((seat) => game.startAt + wait(game, seat))
    : [];
  return { state: game, deadline: nextAfter(now, [game.dueAt ?? undefined, ...wakes]) };
}

const engine: GameEngine<GardenState, unknown, GardenView, GardenOptions> & {
  result(state: GardenState): GardenResult | null;
} = {
  id: 'garden',
  version: ENGINE_VERSION,
  create: (options, seed, seats, now) => stepOf(create(options, seed, seats, now), now),
  act(state, seat: Seat, action, now) {
    const game = cloneState(state);
    const outcome = play(game, seatId(seat), action, now);
    if (outcome !== true) return { reason: outcome || UNAVAILABLE };
    return stepOf(game, now);
  },
  advance(state, now) {
    const game = cloneState(state);
    advanceStage(game, now);
    return stepOf(game, now);
  },
  leave(state, seat, now) {
    const game = cloneState(state);
    leaveStage(game, seat, now);
    return stepOf(game, now);
  },
  view,
  /** The points each seat settled, once the stage is finished; Either Or adds them to its scores. */
  result(state) {
    if (state.phase !== 'finished') return null;
    return {
      points: Object.fromEntries(state.seats.map((seat) => [seat.id, seat.points])),
    };
  },
};

export default engine;
