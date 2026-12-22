// The screen entry reads these from select.ts, so the model stays out of the first download (ARCH-10).
export { gardenOf } from './select.ts';

// What Garden's screen decides from the park a seat is sent, as plain data (GAMES-12, DESIGN-7): the park and the tile
// silhouettes, whether a tile or an installation fits, the points a placement would earn, and the words of the tray.
// Ported from the legacy public/garden-rules.js (the part the browser runs; the judge is the engine's) and
// public/garden-view.js. The room view checks the payload at the socket (packages/contracts/src/games/garden.ts).

export const PARK_WIDTH = 12;
export const PARK_HEIGHT = 10;

export interface TileCell {
  x: number;
  y: number;
  /** `@` the numbered cell, `#` turf, `o` a ring that lets a tree through. */
  mark: string;
  index: number;
}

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

export type Choice = 'stance' | 'alliance' | 'equipment';
export interface ChoiceText {
  number: number;
  title: string;
  options: { value: string; label: string; detail: string }[];
}

/** Choices 6 to 8, with the rival limit the table's size sets. */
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

export function tileFootprint(
  value: number,
  rotation: number,
  trim: readonly number[] = [],
): TileCell[] {
  let cells: readonly TileCell[] = GARDEN_TILES.find((tile) => tile.value === value)?.cells ?? [];
  for (let step = 0; step < rotation; step += 1) {
    const bottom = Math.max(...cells.map((cell) => cell.y));
    cells = cells.map((cell) => ({ ...cell, x: bottom - cell.y, y: cell.x }));
  }
  return trim.length ? cells.filter((cell) => !trim.includes(cell.index)) : [...cells];
}

interface Spot {
  x: number;
  y: number;
}
const beside = (a: Spot, b: Spot): boolean => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
const SIDES = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** A cut may take up to two touching squares, never the numbered one, and must leave one connected lawn without an enclosed gap. */
export function validGardenTrim(tile: number, trim: readonly number[]): boolean {
  if (trim.length > 2 || new Set(trim).size !== trim.length) return false;
  if (!trim.length) return true;
  const cells = tileFootprint(tile, 0);
  const cut = trim.map((index) => cells.find((cell) => cell.index === index && cell.mark !== '@'));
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
      const next = lawn[j];
      if (next && beside(current, next)) linked.push(...lawn.splice(j, 1));
    }
  }
  if (lawn.length) return false;
  const solid = new Set(kept.map((cell) => `${String(cell.x)},${String(cell.y)}`));
  const width = Math.max(...cells.map((cell) => cell.x)) + 1;
  const height = Math.max(...cells.map((cell) => cell.y)) + 1;
  const open = new Set(['-1,-1']);
  const queue: [number, number][] = [[-1, -1]];
  for (const [x, y] of queue) {
    for (const [dx, dy] of SIDES) {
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

export type Terrain = Map<number, string>;
interface Piece {
  tile: number;
  rotation: number;
  x: number;
  y: number;
  trim: readonly number[];
}

export function gardenTerrain(
  features: readonly { x: number; y: number; kind: string }[],
  placements: readonly Piece[],
): Terrain {
  const terrain: Terrain = new Map(features.map((f) => [cellKey(f.x, f.y), f.kind]));
  for (const piece of placements) {
    for (const cell of tileFootprint(piece.tile, piece.rotation, piece.trim)) {
      terrain.set(cellKey(piece.x + cell.x, piece.y + cell.y), cell.mark === 'o' ? 'ring' : 'turf');
    }
  }
  return terrain;
}

export const gardenFeatureAllowed = (x: number, y: number, terrain: Terrain): boolean =>
  Number.isInteger(x) && Number.isInteger(y) && parkCell(x, y) && !terrain.has(cellKey(x, y));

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
export function tileContact(first: Piece | undefined, second: Piece | undefined): number {
  if (!first || !second) return 0;
  const squares = (piece: Piece) =>
    tileFootprint(piece.tile, piece.rotation, piece.trim).map(
      (cell) => [piece.x + cell.x, piece.y + cell.y] as const,
    );
  const other = new Set(squares(second).map(([x, y]) => `${String(x)},${String(y)}`));
  let edges = 0;
  for (const [x, y] of squares(first)) {
    for (const [dx, dy] of SIDES) if (other.has(`${String(x + dx)},${String(y + dy)}`)) edges += 1;
  }
  return edges;
}

// ---- the stage as the room view carries it ----

export interface ParkSeat {
  id: string;
  name: string;
  bot: boolean;
  color: number;
  tile: number | null;
  points: number;
  status: 'placed' | 'passed' | null;
  priority: number;
  seriesScore: number;
  left?: boolean;
  partner?: string;
  pairing?: boolean;
  asksMe?: boolean;
  stance?: string;
  alliance?: string;
  equipment?: string;
  informed?: boolean;
  proposal?: string;
}
export interface ParkFeature {
  x: number;
  y: number;
  kind: 'plus' | 'minus' | 'tree';
  id: string;
}
export interface ParkPlacement {
  id: string;
  tile: number;
  rotation: number;
  x: number;
  y: number;
  trim: number[];
  color: number;
}
/** The park as one seat is sent it (packages/contracts/src/games/garden.ts). */
export interface Park {
  phase: string;
  turn: number;
  order: string[];
  pending: string[];
  features: ParkFeature[];
  placements: ParkPlacement[];
  dueAt: number | null;
  rivalLimit: number;
  activeId: string | null;
  seats: ParkSeat[];
  rivalBonus?: boolean;
  feature?: 'plus' | 'minus' | 'tree';
  featureName?: string;
  share?: { points: number; offer: number | null; recipient: string; proposer: string };
}

/** What a seat sends: one move of the stage, for the park turn it was drawn for. */
export type GardenMove =
  | { action: 'choose'; tile: number }
  | { action: 'decide'; value: string }
  | { action: 'propose'; target: string }
  | { action: 'install'; x: number; y: number }
  | { action: 'place'; x: number; y: number; rotation: number; trim: number[] }
  | { action: 'pass' }
  | { action: 'share-offer'; points: number }
  | { action: 'share-accept' }
  | { action: 'share-even' };

/** Choices 6-8 are made by everyone at once on their own screen. */
export const TOGETHER: ReadonlySet<string> = new Set([
  'stance',
  'alliance',
  'pairing',
  'equipment',
]);

export const FEATURE_NAMES: Readonly<Record<string, string>> = {
  plus: '+1 맨홀',
  minus: '−1 맨홀',
  tree: '가로수',
};

export const RULES = [
  '승점이 낮은 사람부터 타일 하나를 공개로 골라요. 동점이면 우선권 순위가 높은 사람이 먼저예요. 같은 타일을 여러 명이 골라도 되고, 한 번 고르면 바꿀 수 없어요.',
  '배치는 번호가 작은 타일부터, 번호가 같으면 우선권 순으로 해요. 타일은 돌릴 수 있지만 뒤집을 수 없고, 공원 밖으로 나가거나 다른 타일과 겹칠 수 없어요.',
  '놓으면 타일 번호만큼 승점을 얻고, 놓지 못하면 승점이 없어요. 가로수 위에는 구멍 뚫린 칸만 올 수 있고, 잔디로 맨홀을 덮으면 표시된 만큼 승점이 바뀌어요.',
] as const;

export const CANVAS_LABEL = '공원 판. 방향키로 이동, 타일은 R로 회전, Enter로 놓기';

/** The line above the park: whose move it is. */
export function turnLine(park: Park, me: ParkSeat | undefined): string {
  const mine = Boolean(me) && park.activeId === me?.id;
  if (park.phase === 'finished') return '모든 차례가 끝났어요';
  if (TOGETHER.has(park.phase)) {
    return mine ? '내 선택을 기다리고 있어요' : `선택 중 · ${String(park.pending.length)}명 남음`;
  }
  const current = park.seats.find((seat) => seat.id === park.activeId);
  return mine ? '내 차례' : `${current?.name ?? ''} 차례`;
}

/** One seat of the order strip: its position, name and what it holds now. */
export function orderRow(park: Park, seat: ParkSeat, index: number, selfId: string | undefined) {
  const group = TOGETHER.has(park.phase);
  const now = group ? park.pending.includes(seat.id) : seat.id === park.activeId;
  const partner = park.seats.find((other) => other.id === seat.partner)?.name ?? '';
  const state = seat.left
    ? '나감'
    : [
        seat.status === 'placed'
          ? `${String(seat.points)}점`
          : seat.status === 'passed'
            ? `배치 실패 ${String(seat.points)}점`
            : seat.tile
              ? `${String(seat.tile)}번`
              : `우선권 ${String(seat.priority)}`,
        group && (now ? '고르는 중' : '선택 완료'),
        seat.partner && `상생 ${partner}`,
      ]
        .filter(Boolean)
        .join(' · ');
  return {
    now,
    position: index + 1,
    name: seat.name + (seat.id === selfId ? ' (나)' : seat.bot ? ' (봇)' : ''),
    state,
  };
}

/** The tray's title and the line under it. */
export function trayText(
  park: Park,
  me: ParkSeat | undefined,
  choices: Record<Choice, ChoiceText>,
): { title: string; info: string } {
  const mine = Boolean(me) && park.activeId === me?.id;
  const phase = park.phase;
  const decision = phase in choices ? choices[phase as Choice] : undefined;
  const picked = decision?.options.find(({ value }) => value === me?.[phase as Choice]);
  const title =
    phase === 'finished'
      ? '배치 완료'
      : phase === 'choose'
        ? '타일 고르기'
        : decision
          ? `선택 ${String(decision.number)} · ${decision.title}`
          : phase === 'pairing'
            ? '선택 7 · 상생 짝 정하기'
            : phase === 'install'
              ? `${park.featureName ?? ''} 놓기`
              : phase === 'share'
                ? '상생 승점 나누기'
                : '타일 놓기';
  const info =
    phase === 'finished'
      ? `${String(park.placements.length)}명이 배치에 성공했어요.${park.rivalBonus ? ' 견제를 고르고 배치한 사람은 5점을 더 받았어요.' : ''}`
      : phase === 'choose'
        ? '번호가 작을수록 먼저 놓아요. 번호가 곧 배치 승점이에요.'
        : phase === 'pairing'
          ? me?.partner
            ? '짝이 정해졌어요. 다른 사람을 기다리고 있어요.'
            : me?.alliance === 'pair'
              ? '서로를 고르면 2인 팀이 돼요. 시간이 끝나면 남은 사람끼리 배치 순서대로 짝이 돼요.'
              : '상생을 고른 사람들이 짝을 정하고 있어요.'
          : decision
            ? mine
              ? '내 화면에서만 보여요. 모두 고르면 다음으로 넘어가요.'
              : picked
                ? `내 선택 · ${picked.label}`
                : '다른 사람의 선택을 기다리고 있어요.'
            : phase === 'install'
              ? '맨홀을 모두 놓은 뒤 가로수를 놓아요. 이미 무언가 놓인 칸에는 놓을 수 없어요.'
              : phase === 'share'
                ? `두 타일이 맞닿은 변으로 ${String(park.share?.points ?? 0)}점을 얻었어요.`
                : mine
                  ? '판에서 칸을 선택한 뒤 배치 버튼을 누르거나, 타일을 판으로 끌어 놓으세요.'
                  : '놓인 타일은 다음 차례에도 판에 남아요.';
  return { title, info };
}

export interface Preview {
  feature?: 'plus' | 'minus' | 'tree';
  valid: boolean;
  cells: { x: number; y: number; mark: string; blocked: boolean }[];
  x: number;
  y: number;
}

/** The preview of the held or selected spot and the words under the park. */
export function previewOf(
  park: Park,
  me: ParkSeat,
  terrain: Terrain,
  cursor: Spot | null,
  rotation: number,
  trim: readonly number[],
  hint: boolean,
): { preview: Preview | null; status: string; invalid: boolean } {
  const mine = park.activeId === me.id;
  const selection = hint ? ' · 클릭해 위치 선택' : '';
  if (mine && park.phase === 'install' && cursor) {
    const valid = gardenFeatureAllowed(cursor.x, cursor.y, terrain);
    return {
      preview: {
        ...(park.feature ? { feature: park.feature } : {}),
        valid,
        cells: [{ ...cursor, mark: '#', blocked: !valid }],
        ...cursor,
      },
      status: `${String(cursor.y + 1)}행 ${String(cursor.x + 1)}열 · ${valid ? (park.featureName ?? '') + selection : '이미 차 있거나 공원 밖이에요.'}`,
      invalid: !valid,
    };
  }
  if (mine && park.phase === 'place' && cursor && me.tile) {
    const grip = tileFootprint(me.tile, rotation).find((cell) => cell.mark === '@') ?? {
      x: 0,
      y: 0,
    };
    const x = cursor.x - grip.x;
    const y = cursor.y - grip.y;
    const placement = gardenPlacement(me.tile, rotation, x, y, terrain, trim);
    const legalTrim = validGardenTrim(me.tile, trim);
    const valid = legalTrim && placement.valid;
    const points = me.tile * (me.stance === 'attack' ? 2 : 1) + placement.bonus;
    const partner = park.placements.find((piece) => piece.id === me.partner);
    const contact = tileContact({ tile: me.tile, rotation, x, y, trim }, partner);
    return {
      preview: { valid, cells: placement.cells, x, y },
      status: valid
        ? `${String(cursor.y + 1)}행 ${String(cursor.x + 1)}열 · 놓으면 ${String(points)}점${contact ? ` · 상생 ${String(contact)}변` : ''}${selection}`
        : legalTrim
          ? '타일이 다른 조각이나 가로수와 겹치거나 공원을 벗어났어요.'
          : '붙어 있는 칸만 자를 수 있고, 잔디가 한 덩어리로 남으며 가운데에 빈칸이 생기면 안 돼요.',
      invalid: !valid,
    };
  }
  if (mine && park.phase === 'place') {
    return {
      preview: null,
      status: '타일을 끌어 놓거나 판에서 위치를 탭하세요.',
      invalid: false,
    };
  }
  if (mine && park.phase === 'install') {
    return { preview: null, status: '판에서 설치할 자리를 고르세요.', invalid: false };
  }
  return { preview: null, status: '', invalid: false };
}

/** The park's scores, highest first (legacy #garden-scores). */
export function scoreRows(park: Park): { seat: ParkSeat; score: number }[] {
  return park.seats
    .filter((seat) => !seat.left)
    .map((seat) => ({ seat, score: seat.points + seat.seriesScore }))
    .sort((a, b) => b.score - a.score || a.seat.priority - b.seat.priority);
}

/** What moves the cursor on the park for an arrow key; Enter and Space place, Escape clears. */
export const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

export function moveCursor(from: Spot | null, key: string): Spot | undefined {
  const offset = ARROWS[key];
  if (!offset) return undefined;
  const { x, y } = from ?? { x: Math.floor(PARK_WIDTH / 2), y: Math.floor(PARK_HEIGHT / 2) };
  return {
    x: Math.max(0, Math.min(PARK_WIDTH - 1, x + offset[0])),
    y: Math.max(0, Math.min(PARK_HEIGHT - 1, y + offset[1])),
  };
}

// ---- the words drawn on the park (DESIGN-21) ----

/** The least size of a word on the park, in CSS px on the screen. */
const PARK_TEXT = 12;
/** The width of a digit or a sign, in ems. */
const GLYPH = 0.6;

/** Whether a park square `cell` px wide holds this label at the least size; where it does not, the sign stands alone. */
export const parkLabelFits = (text: string, cell: number): boolean =>
  text.length * GLYPH * PARK_TEXT <= cell;

/** The width a label takes at the least size, as a share of a square. */
export const parkLabelWidth = (text: string, cell: number): number =>
  (text.length * GLYPH * PARK_TEXT) / cell;

/**
 * The orthographic camera of the 3D park on a canvas of this size: half the height it shows, in squares; the px a square
 * is wide; and how much of its depth the view keeps. The straight view is the farther of the two.
 */
export function parkCamera(width: number, height: number, straight: boolean) {
  const span = Math.max((7.22 * height) / width, straight ? 5.9 : 4.8);
  return { span, cell: height / (2 * span), tilt: straight ? 1 : 17.16 / Math.hypot(17.16, 11.4) };
}
