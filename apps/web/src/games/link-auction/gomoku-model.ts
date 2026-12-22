// The screen entry reads these from select.ts, so the model stays out of the first download (ARCH-10).
export { gomokuOf, seatOf } from './select.ts';

// What Point Gomoku's screen decides from the board a seat is sent, as plain data (GAMES-13, DESIGN-7): the points a
// press marks, the chips each marked point carries, the stand of the seat tags and the lines of the message. Ported
// from the legacy gomoku-view.js and gomoku-rules.js; the wording is the legacy wording. The room view checks this
// payload at the socket (packages/contracts/src/games/link-auction.ts); this is the shape the screen reads.

export const GOMOKU_SIZE = 19;
export const GOMOKU_FIELDS = GOMOKU_SIZE ** 2;
/** The chips a round starts with before what the last round carried over. */
export const ROUND_COINS = 10;

export type Cell = number | null;
export interface GomokuSeat {
  id: string;
  name: string;
  bot: boolean;
  color: number;
  locked: boolean;
}
export interface GomokuResult {
  winners: string[];
  lines: number[][];
  reason: 'five' | 'tie' | 'blocked' | 'left';
  ranking: string[];
  pieces: Record<string, number>;
}
export interface GomokuView {
  size: 19;
  board: Cell[];
  phase: 'target' | 'bid' | 'finished';
  round: number;
  turn: number;
  dueAt: number | null;
  activeId: string | null;
  selectorId: string | null;
  seats: GomokuSeat[];
  coins?: number;
  bid: number[] | null;
  marks: number[];
  last: { cells: number[]; round: number } | null;
  result: GomokuResult | null;
}

/** What a seat sends: mark three points by the ends of their line, or put chips on the marked points. */
export type GomokuAction =
  { action: 'target'; start: number; end: number } | { action: 'bid'; coins: number[] };

/** The key an action echoes so a late one is refused without replaying (PLAY-8): `<phase>/<round>/<turn>`. */
export const turnKey = (view: Pick<GomokuView, 'phase' | 'round' | 'turn'>) =>
  `${view.phase}/${String(view.round)}/${String(view.turn)}`;

export const location = (index: number) =>
  `${String(Math.floor(index / GOMOKU_SIZE) + 1)}행 ${String((index % GOMOKU_SIZE) + 1)}열`;

// ---- the board rules (public/gomoku-rules.js) ----

const coordinates = (index: number): [number, number] => [
  index % GOMOKU_SIZE,
  Math.floor(index / GOMOKU_SIZE),
];

/** The index of a point, or -1 outside the board. */
export function gomokuField(x: number, y: number): number {
  if (x < 0 || y < 0 || x >= GOMOKU_SIZE || y >= GOMOKU_SIZE) return -1;
  return y * GOMOKU_SIZE + x;
}

const onBoard = (cell: number) => Number.isInteger(cell) && cell >= 0 && cell < GOMOKU_FIELDS;

/** The three empty points on one line between two points two steps apart, in index order, or null. */
export function gomokuLine(board: readonly Cell[], start: number, end: number): number[] | null {
  if (!onBoard(start) || !onBoard(end)) return null;
  const [x, y] = coordinates(start);
  const [endX, endY] = coordinates(end);
  const dx = endX - x;
  const dy = endY - y;
  if (![0, 2].includes(Math.abs(dx)) || ![0, 2].includes(Math.abs(dy)) || (!dx && !dy)) return null;
  const middle = gomokuField(x + dx / 2, y + dy / 2);
  const line = [start, middle, end].sort((a, b) => a - b);
  return line.every((cell) => board[cell] === null) ? line : null;
}

/** A legal triple holding both points: its two ends, or two neighbours continued past the second (else back behind the first). */
export function gomokuSpan(board: readonly Cell[], first: number, second: number): number[] | null {
  const direct = gomokuLine(board, first, second);
  if (direct || !onBoard(first) || !onBoard(second)) return direct;
  const [x, y] = coordinates(first);
  const [nextX, nextY] = coordinates(second);
  const dx = nextX - x;
  const dy = nextY - y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) !== 1) return null;
  return (
    gomokuLine(board, first, gomokuField(nextX + dx, nextY + dy)) ??
    gomokuLine(board, gomokuField(x - dx, y - dy), second)
  );
}

// ---- marking the points ----

/** What a press has made so far: the point the keyboard cursor stands on, the first point, and the chosen triple. */
export interface Marking {
  focus?: number;
  anchor?: number;
  selected?: number[];
}

export const isSelector = (game: GomokuView, self: string) =>
  game.phase === 'target' && game.activeId === self;

/** A press on a point: it becomes the first point, or with the first point set it completes the triple. */
export function press(game: GomokuView, self: string, marking: Marking, index: number): Marking {
  if (!isSelector(game, self) || game.board[index] !== null) return marking;
  const { anchor } = marking;
  const line =
    anchor === undefined || anchor === index ? null : gomokuSpan(game.board, anchor, index);
  return anchor !== undefined && line
    ? { focus: index, anchor, selected: line }
    : { focus: index, anchor: index };
}

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** The point an arrow key moves the cursor to (the middle of the board from nowhere), or undefined for other keys. */
export function arrowTo(key: string, focus: number | undefined): number | undefined {
  const direction = ARROWS[key];
  if (!direction) return undefined;
  const index = focus ?? Math.floor(GOMOKU_FIELDS / 2);
  const x = Math.max(0, Math.min(GOMOKU_SIZE - 1, (index % GOMOKU_SIZE) + direction[0]));
  const y = Math.max(0, Math.min(GOMOKU_SIZE - 1, Math.floor(index / GOMOKU_SIZE) + direction[1]));
  return y * GOMOKU_SIZE + x;
}

/** The points that would finish a triple with the first point, shown once it is set and no triple is chosen. */
export function hints(game: GomokuView, self: string, { anchor, selected }: Marking): Set<number> {
  const cells = new Set<number>();
  if (!isSelector(game, self) || anchor === undefined || selected) return cells;
  const [x, y] = coordinates(anchor);
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const cell = gomokuField(x + dx, y + dy);
      if (cell >= 0 && cell !== anchor && gomokuSpan(game.board, anchor, cell)) cells.add(cell);
    }
  }
  return cells;
}

/** The note under the board while the points are chosen. */
export function markingNote(marking: Marking): string {
  return marking.selected
    ? `${marking.selected.map(location).join(' · ')}을 골랐어요. 다른 지점을 누르면 다시 고를 수 있어요.`
    : '같은 줄에서 바로 옆이나 한 칸 건너의 빈 지점을 눌러 세 지점을 정하세요.';
}

// ---- the chips ----

const sum = (bid: readonly number[]) => bid.reduce((total, coin) => total + coin, 0);
export const spent = sum;

/**
 * While I bid, each marked point carries its number in the line and my chips on it: the stepper's count while I
 * choose, my sent bid once it is locked. Only my own bid is in the view.
 */
export function stakes(
  game: GomokuView,
  self: string,
  coins: readonly number[],
): (number | undefined)[] {
  const mine = game.seats.find((seat) => seat.id === self);
  if (game.phase !== 'bid' || !mine) return [];
  return game.marks.map((_, index) => (mine.locked ? game.bid?.[index] : coins[index]));
}

// While I bid, my chips on a marked point stand on a free point beside it, so they cover no stone and no other marked
// point: straight across the line (one step of `across` for its kind of line) when that side is free, else another free
// neighbour.
const ACROSS: Record<number, readonly [number, number]> = {
  1: [0, -1],
  [GOMOKU_SIZE]: [-1, 0],
  [GOMOKU_SIZE + 1]: [1, -1],
  [GOMOKU_SIZE - 1]: [-1, -1],
};
const AROUND: readonly (readonly [number, number])[] = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];

/**
 * Where each marked point's chip stands, as a step [dx, dy] to a free point (no stone, not marked, not another chip's,
 * and nearer to this marked point than to the others), or null when no point beside it is free: then the count is in
 * the point's row of the tray only. All three take the same side of the line when its points are free.
 */
export function placeStakes(
  board: readonly Cell[],
  order: readonly number[],
): (readonly [number, number] | null)[] {
  const points = order.map(coordinates);
  const free = (x: number, y: number) => {
    const cell = gomokuField(x, y);
    return cell >= 0 && board[cell] === null && !order.includes(cell);
  };
  const [ax, ay] = ACROSS[Math.abs((order[1] ?? 0) - (order[0] ?? 0))] ?? [0, -1];
  const sides = [1, -1].sort(
    (a, b) =>
      points.filter(([x, y]) => free(x + b * ax, y + b * ay)).length -
      points.filter(([x, y]) => free(x + a * ax, y + a * ay)).length,
  );
  for (const side of sides) {
    if (points.every(([x, y]) => free(x + side * ax, y + side * ay))) {
      return points.map(() => [side * ax, side * ay] as const);
    }
  }
  const distance = ([x, y]: readonly [number, number], [px, py]: readonly [number, number]) =>
    (x - px) ** 2 + (y - py) ** 2;
  const taken = new Set<number>();
  // Straight across first, then past the end of the line, then the other points touching it, then two points across.
  const [first = [0, 0], second = [0, 0]] = points;
  const along: readonly [number, number] = [second[0] - first[0], second[1] - first[1]];
  const steps: (readonly [number, number])[] = [
    ...sides.map((side) => [side * ax, side * ay] as const),
    along,
    [-along[0], -along[1]],
    ...AROUND,
    ...sides.map((side) => [2 * side * ax, 2 * side * ay] as const),
  ];
  return points.map((point, own) => {
    for (const [dx, dy] of steps) {
      const spot: [number, number] = [point[0] + dx, point[1] + dy];
      const cell = gomokuField(...spot);
      if (
        !free(...spot) ||
        taken.has(cell) ||
        points.some((other, at) => at !== own && distance(spot, other) <= distance(spot, point))
      ) {
        continue;
      }
      taken.add(cell);
      return [dx, dy] as const;
    }
    return null;
  });
}

/** One part of the bid's note; a part marked `more` gives way in a tray with no room for it. */
export type NotePart = readonly [text: string, more?: boolean];

/** The note beside my purse while I choose chips: what the rest carries over, the least bid, and the tie. */
export function bidNote(game: GomokuView, self: string, remaining: number): NotePart[] {
  const tie: NotePart[] =
    game.seats.length === 1
      ? [['혼자라 모두 내 돌이에요.']]
      : game.selectorId === self
        ? [['내가 고른 라운드라 ', true], ['같은 수면 상대 돌이에요.']]
        : [['상대가 고른 라운드라 ', true], ['같은 수면 내 돌이에요.']];
  return [
    [`이대로 걸면 다음 라운드는 ${String(ROUND_COINS + Math.floor(remaining / 2))}개로 시작해요. `],
    ['지점마다 1개 이상 걸어요. ', true],
    ...tie,
  ];
}

// ---- the lines of the table ----

export const RULES: readonly string[] = [
  '19×19 판에서 겨뤄요. 고르는 사람이 가로·세로·대각선 중 한 줄로 나란히 붙은 빈 지점 세 곳을 정하고, 다음 라운드에는 상대가 골라요.',
  '세 지점이 공개되면 두 사람이 지점마다 칩을 걸어요. 더 많이 건 사람의 돌이 놓이고, 같은 수를 걸면 고르지 않은 사람의 돌이 놓여요.',
  '라운드마다 칩 10개를 새로 받아요. 쓰지 않고 남긴 칩은 절반만(소수점 버림) 다음 라운드로 넘어가요.',
  '먼저 오목을 만든 사람이 이겨요. 같은 라운드에 둘 다 만들면 더 많이 만든 사람이 이겨요. 여섯 개 이상 이어진 줄은 오목으로 세지 않아요.',
];

const REASONS: Record<string, string> = {
  tie: '두 사람이 같은 수의 오목을 한꺼번에 만들어 비겼어요.',
  blocked: '나란히 비어 있는 세 지점이 더 없어 비겼어요.',
  left: '상대가 나가서 대국이 끝났어요.',
};
// The end named on the table, the way the caption words it: a five, a draw by equal fives or by no line left, a rival who left.
const OUTCOMES: Record<string, string> = {
  five: '오목 완성',
  tie: '같은 수의 오목',
  blocked: '둘 곳 없음',
  left: '상대 퇴장',
};

const nameOf = (game: GomokuView, id: string | null | undefined) =>
  game.seats.find((seat) => seat.id === id)?.name ?? '';

/**
 * The message over the board in the pieces it may break between: the round, a player's name (the only piece that may be
 * cut short) and the words that stay whole.
 */
export interface MessageParts {
  lead?: string;
  name?: string;
  rest: string;
}

/** The round and whose turn it is, or how the game ended. */
export function messageParts(game: GomokuView, self: string): MessageParts {
  if (game.phase === 'finished' && game.result) {
    const { winners, reason } = game.result;
    const end = OUTCOMES[reason] ?? '대국 종료';
    return winners.length !== 1 || reason === 'tie' || reason === 'blocked'
      ? { rest: `무승부 · ${end}` }
      : { name: nameOf(game, winners[0]), rest: ` 승리 · ${end}` };
  }
  const lead = `${String(game.round)}라운드 · `;
  if (game.phase === 'bid') return { lead, rest: '비공개로 칩 걸기' };
  const selector = game.seats.find((seat) => seat.id === game.activeId);
  return selector?.id === self
    ? { lead, rest: '내가 고를 차례' }
    : { lead, name: selector?.name ?? '', rest: ' 님이 고를 차례' };
}

/** The tray's title and prompt while no chips are set (choosing the points, waiting, or the end). */
export function trayText(game: GomokuView, self: string): { title: string; text: string } {
  if (game.phase === 'target') {
    return {
      title: '세 지점 고르기',
      text: isSelector(game, self)
        ? '한 줄로 나란히 붙은 빈 지점 세 곳을 골라요. 먼저 한 지점을 누르세요.'
        : `${nameOf(game, game.activeId)} 님이 세 지점을 고르고 있어요. 공개되면 지점마다 칩을 걸어요.`,
    };
  }
  if (game.phase === 'bid') {
    return { title: '비공개로 칩 걸기', text: '두 사람이 세 지점에 칩을 걸고 있어요.' };
  }
  const { winners, reason } = game.result ?? { winners: [], reason: 'blocked' };
  return {
    title: '대국 종료',
    text:
      REASONS[reason] ??
      `${nameOf(game, winners[0])} 님이 오목을 완성했어요. 판에서 완성한 줄을 확인할 수 있어요.`,
  };
}

export interface SeatTag {
  id: string;
  color: number;
  name: string;
  /** Whose seat it is, kept apart from the name so that it stays whole when the name is cut short. */
  mark?: '(나)' | '(봇)';
  selector: boolean;
  done: boolean;
}

/** A seat is its stone, its name, the marker of the one who chose the points and a badge once the bid is sent. */
export function seatTags(game: GomokuView, self: string): SeatTag[] {
  return game.seats.map((seat) => ({
    id: seat.id,
    color: seat.color,
    name: seat.name,
    ...(seat.id === self ? { mark: '(나)' as const } : seat.bot ? { mark: '(봇)' as const } : {}),
    selector: seat.id === game.selectorId,
    done: seat.locked && game.phase === 'bid',
  }));
}

export interface LastPart {
  color: number;
  words: string;
  count: number;
}

/**
 * How many of the last round's three points each colour took, counted from the stones on its cells. Only stones:
 * no chip count of either bid is known here or shown.
 */
export function lastParts(game: GomokuView, self: string): LastPart[] {
  const cells = game.last?.cells ?? [];
  if (!cells.length) return [];
  const mine = game.seats.find((seat) => seat.id === self);
  const part = (color: number, words: string): LastPart => ({
    color,
    words,
    count: cells.filter((cell) => game.board[cell] === color).length,
  });
  if (!mine) return [part(0, '흑돌'), part(1, '백돌')];
  return [
    part(mine.color, '내 돌'),
    ...(game.seats.length > 1 ? [part(1 - mine.color, '상대 돌')] : []),
  ];
}

/** The points whose stone is new since the board before it, in the order they are set down. */
export const placedSince = (
  before: readonly Cell[] | undefined,
  board: readonly Cell[],
): number[] =>
  before
    ? board.flatMap((color, index) => (color !== null && before[index] === null ? [index] : []))
    : [];

/** The point's accessible name: its place, its stone, and whether it is marked. */
export function pointLabel(index: number, color: Cell, marked: boolean): string {
  return [
    location(index),
    ...(color === 0 ? ['흑돌'] : []),
    ...(color === 1 ? ['백돌'] : []),
    ...(marked ? ['선택'] : []),
  ].join(' · ');
}
