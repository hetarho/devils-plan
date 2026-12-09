import type { RoomView } from '@archive/contracts';

// What Wall Go's screen decides from the board a seat is sent, as plain data (GAMES-14, DESIGN-9): the order the
// pawns are placed in, the lands tinted when a round closes, the turn line, the seat tags and the result rows.
// Ported from the legacy wall-view.js; the wording is the legacy wording. The room view checks this payload at
// the socket (packages/contracts/src/games/boundary.ts); this is the shape the screen reads.

export type Kind = 'square' | 'circle';
export interface Pawn {
  id: string;
  color: number;
  kind: Kind;
  cell: number;
}
export interface Seat {
  id: string;
  name: string;
  color: number;
  bot: boolean;
  breaker: boolean;
  left: boolean;
}
export interface Standing {
  id: string;
  points: number;
  biggest: number;
  left?: boolean;
}
export interface Move {
  from: number;
  to: number;
  break?: string;
}
export interface WallView {
  size: number;
  turn: number;
  phase: 'setup' | 'move' | 'wall' | 'finished';
  round: 1 | 2;
  duel: boolean;
  survivor?: string;
  activeId: string | null;
  seats: Seat[];
  pieces: Pawn[];
  walls: string[];
  dueAt: number | null;
  setupKind: Kind | null;
  setupKinds: Kind[];
  moves: Move[];
  borders: { from: number; to: number; edge: string }[];
  moved: number | null;
  skipped: string[];
  standings: Standing[] | null;
  closing: { walls: string[]; pieces: Pawn[] } | null;
  result: {
    winners: string[];
    ranking: string[];
    scores: Standing[];
    pieces: Record<string, number>;
  } | null;
  /** `classic` on the season 2 rules (GAMES-14); absent on the season 3 rules. */
  variant?: 'classic';
}

export const wallOf = (view: RoomView): WallView | undefined => view.wall as WallView | undefined;

/**
 * My seat in the board: the engine names its seats by their place at the table, not by the room's player IDs, and a
 * name is unique in a room, so the seat that carries my name is mine. A viewer without a seat gets an empty ID.
 */
export function seatOf(view: RoomView, wall: WallView): string {
  const me = view.players.find((player) => player.id === view.selfId);
  return (me && wall.seats.find((seat) => seat.name === me.name)?.id) ?? '';
}
/** The AI label of each wall seat whose room player holds an AI choice, keyed by wall seat id (ADMIN-2). */
export function aiLabelsOf(
  view: RoomView,
  wall: WallView,
  label: (value: string | null | undefined) => string,
): Map<string, string> {
  const labels = new Map<string, string>();
  for (const player of view.players) {
    const text = label(player.botAi);
    const seat = text ? wall.seats.find((entry) => entry.name === player.name) : undefined;
    if (seat) labels.set(seat.id, text);
  }
  return labels;
}
/** The board while the first round's areas are on show, before the one-on-one is drawn. */
export type Shown = Omit<WallView, 'phase'> & { phase: WallView['phase'] | 'recap' };

/** How long the first round's last wall and areas stay before the one-on-one board is laid out. */
export const RECAP_MS = 3800;

export const edgeName = (a: number, b: number) =>
  a < b ? `${String(a)}:${String(b)}` : `${String(b)}:${String(a)}`;
export const cellsOf = (edge: string): [number, number] => {
  const [a = 0, b = 0] = edge.split(':').map(Number);
  return [a, b];
};

export const label = (cell: number, size: number) =>
  `${String(Math.floor(cell / size) + 1)}행 ${String((cell % size) + 1)}열`;

/** The season 2 rules: every pawn is one kind, moves are 0 to 2 squares and a break is a choice of its own (T296). */
export const isClassic = (view: Pick<WallView, 'variant'>) => view.variant === 'classic';

/** Whether a seat still holds the break of a season 2 table of three or four; two seats play without one. */
export const canBreak = (view: Pick<WallView, 'variant' | 'seats'>, self: string) =>
  isClassic(view) && view.seats.find((seat) => seat.id === self)?.breaker === true;

/** The distinct walls the seat in turn may break, from its moves; empty when it has no break or none beside a pawn. */
export const breakable = (moves: readonly Move[]): string[] => [
  ...new Set(moves.flatMap((move) => (move.break ? [move.break] : []))),
];

/** The moves a classic seat chooses among: those without a break, or those with the chosen wall broken. */
export const classicMoves = (moves: readonly Move[], broken: string | undefined): Move[] =>
  moves
    .filter((move) => (move.break ?? undefined) === broken)
    .map(({ from, to }) => ({ from, to }));

export const kindName = (kind: Kind) => (kind === 'square' ? '네모 말' : '둥근 말');

/** Where a wall's rail sits on the board, as percentages of its side, and whether it runs up and down. */
export function edgePlace(edge: string, size: number) {
  const [a, b] = cellsOf(edge);
  return {
    vertical: b - a === 1,
    left: (((a % size) + (b % size) + 1) / 2 / size) * 100,
    top: ((Math.floor(a / size) + Math.floor(b / size) + 1) / 2 / size) * 100,
  };
}

/** The turn key a `game.act` echoes: `<phase>/<round>/<turn>` of the engine state (PLAY-8). */
export const turnKey = (view: Pick<WallView, 'phase' | 'round' | 'turn'>) =>
  `${view.phase}/${String(view.round)}/${String(view.turn)}`;

const SIDES: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

export interface Land {
  color: number;
  /** Each cell of the land with its distance from the owner's pieces. */
  far: Map<number, number>;
}

/** Every walled-off area that holds one player's pieces only, with each cell's distance from those pieces. */
export function territories({
  size,
  walls,
  pieces,
}: Pick<WallView, 'size' | 'walls' | 'pieces'>): Land[] {
  const closed = new Set(walls);
  const near = (cell: number) =>
    SIDES.flatMap(([dx, dy]) => {
      const x = (cell % size) + dx;
      const y = Math.floor(cell / size) + dy;
      const next = y * size + x;
      return x < 0 || y < 0 || x >= size || y >= size || closed.has(edgeName(cell, next))
        ? []
        : [next];
    });
  const spread = (sources: number[]) => {
    const far = new Map(sources.map((cell) => [cell, 0]));
    const queue = [...sources];
    for (const cell of queue) {
      for (const next of near(cell)) {
        if (far.has(next)) continue;
        far.set(next, (far.get(cell) ?? 0) + 1);
        queue.push(next);
      }
    }
    return far;
  };
  const lands: Land[] = [];
  const seen = new Set<number>();
  for (const piece of pieces) {
    if (seen.has(piece.cell)) continue;
    const area = spread([piece.cell]);
    const inside = pieces.filter((other) => area.has(other.cell));
    for (const other of inside) seen.add(other.cell);
    if (inside.every((other) => other.id === piece.id)) {
      lands.push({ color: piece.color, far: spread(inside.map((other) => other.cell)) });
    }
  }
  return lands;
}

/**
 * Who plays in what order: the drawn seat order, and in the one-on-one after the first round the challenger with
 * more land first. The survivor watching the one-on-one and a seat that left take no place.
 */
export function playOrder(view: Shown): string[] {
  const ids =
    view.duel && view.standings
      ? view.standings.slice(1).map((entry) => entry.id)
      : view.seats.map((seat) => seat.id);
  return ids.filter(
    (id) => id !== view.survivor && !view.seats.find((seat) => seat.id === id)?.left,
  );
}

/** The pawns are placed in that order and then in reverse: the seat placing now has already placed one on the way back. */
export const returning = (view: Shown) => {
  if (isClassic(view)) {
    // two seats start with two pawns on fixed squares; they place the other two A, B, B, A
    const fixed = view.seats.length === 2 ? 2 : 0;
    return view.pieces.filter((piece) => piece.id === view.activeId).length > fixed;
  }
  return view.pieces.some(
    (piece) => piece.id === view.activeId && !(view.duel && piece.kind === 'circle'),
  );
};

export const isClosed = (view: Shown) => view.phase === 'finished' || view.phase === 'recap';

/** The turn line: the stage gives way first, then a long name; the step and whose turn it is stay (DESIGN-9). */
export interface TurnLine {
  stage: string;
  step?: string;
  mine?: boolean;
  who?: string;
}
export function turnLine(view: Shown, self: string): TurnLine {
  if (view.phase === 'recap') return { stage: '1라운드 영역 정산 · 곧 1대1을 시작해요' };
  if (isClosed(view)) return { stage: '영역 정산' };
  const count = view.seats.length;
  const stage = isClassic(view)
    ? '시즌 2 규칙'
    : count === 1
      ? '연습'
      : count === 3
        ? view.duel
          ? '2라운드 1대1'
          : '1라운드 3인전'
        : '1대1';
  const step = view.phase === 'setup' ? '말 놓기' : view.phase === 'wall' ? '벽 세우기' : '말 이동';
  const active = view.seats.find((seat) => seat.id === view.activeId);
  return view.activeId === self
    ? { stage, step, mine: true }
    : { stage, step, who: active?.name ?? '' };
}

export interface SeatTag {
  id: string;
  name: string;
  color: number;
  /** The seat's place in the order of play, or undefined when it takes none. */
  place?: number;
  active: boolean;
  /** An arrow follows this tag in the placement order. */
  then: boolean;
  tag: string;
  breaking: boolean;
  note: string;
}

/** The roster: every seat a tag of one height with one note line, in the order of play (DESIGN-9). */
export function seatTags(
  view: Shown,
  self: string,
  aiLabels: ReadonlyMap<string, string> = new Map(),
): SeatTag[] {
  const classic = isClassic(view);
  const order = isClosed(view) ? [] : playOrder(view);
  const place = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  return view.seats
    .slice()
    .sort((a, b) => place(a.id) - place(b.id))
    .map((seat) => {
      const first = isClosed(view)
        ? undefined
        : view.standings?.find((entry) => entry.id === seat.id);
      const watching = seat.id === view.survivor && view.phase !== 'finished';
      const breaking = !seat.left && !watching && seat.breaker;
      const note = seat.left
        ? '나감'
        : watching
          ? '생존 확정'
          : breaking
            ? classic
              ? '벽 깨기 1회'
              : '벽 부수기 1회'
            : first
              ? `1라운드 ${String(first.points)}칸`
              : '';
      return {
        id: seat.id,
        name: seat.name,
        color: seat.color,
        ...(place(seat.id) < order.length ? { place: place(seat.id) } : {}),
        active: seat.id === view.activeId,
        then: place(seat.id) < order.length - 1,
        tag: seat.id === self ? '나' : (aiLabels.get(seat.id) ?? (seat.bot ? '봇' : '')),
        breaking,
        note,
      };
    });
}

/** The class that draws the placement arrows: forward, or back on the way the second pawns are placed. */
export function rosterFlow(view: Shown): '' | 'wall-pass-on' | 'wall-pass-back' {
  if (view.phase !== 'setup' || playOrder(view).length < 2) return '';
  return returning(view) ? 'wall-pass-back' : 'wall-pass-on';
}

export interface ScoreRow {
  id: string;
  rank: number;
  name: string;
  color: number;
  /** Absent for a seat that left without land. */
  area?: string;
  top?: string;
  outcome: string;
}

function scoreRow(
  view: Shown,
  entry: Standing,
  index: number,
  entries: readonly Standing[],
  outcome: string,
  from = '',
): ScoreRow | undefined {
  const seat = view.seats.find((player) => player.id === entry.id);
  if (!seat) return undefined;
  // The largest area only decides between equal areas, so it shows then.
  const tied = entries.some((other) => other !== entry && other.points === entry.points);
  return {
    id: seat.id,
    rank: index + 1,
    name: seat.name,
    color: seat.color,
    ...(!seat.left || entry.points ? { area: `${from}${String(entry.points)}칸` } : {}),
    ...(tied ? { top: `· 최대 ${String(entry.biggest)}칸` } : {}),
    outcome,
  };
}

/** The result: one row per seat with rank, name, area and outcome (DESIGN-9). */
export function resultRows(view: Shown): ScoreRow[] {
  if (!view.result) return [];
  const { scores, winners } = view.result;
  const trio = view.seats.length === 3 && !isClassic(view);
  return scores.flatMap((entry, index) => {
    const seat = view.seats.find((player) => player.id === entry.id);
    if (!seat) return [];
    const won = winners.includes(seat.id);
    const outcome = seat.left
      ? '나감'
      : view.seats.length === 1
        ? '연습 끝'
        : trio
          ? won
            ? '생존 · 피스 1개'
            : '탈락'
          : won
            ? winners.length > 1
              ? '무승부'
              : '승리'
            : '패배';
    const row = scoreRow(
      view,
      entry,
      index,
      scores,
      outcome,
      trio && seat.id === view.survivor && view.round === 2 ? '1라운드 ' : '',
    );
    return row ? [row] : [];
  });
}

/** The first round's areas while they are on show before the one-on-one. */
export function recapRows(view: Shown): ScoreRow[] {
  const standings = view.standings ?? [];
  return standings.flatMap((entry, index) => {
    const row = scoreRow(view, entry, index, standings, index ? '1대1 진출' : '생존 확정');
    return row ? [row] : [];
  });
}

const nameOf = (view: Shown, id: string) => view.seats.find((seat) => seat.id === id)?.name ?? '';
const areas = (view: Shown, entries: readonly Standing[]) =>
  entries
    .map(
      (entry) =>
        `${nameOf(view, entry.id)} ${String(entry.points)}칸(가장 넓은 영역 ${String(entry.biggest)}칸)`,
    )
    .join(' · ');

/** The areas of a settled round are a record: they are kept with the game information, not on the table. */
export function areasRecord(view: Shown): string {
  if (view.phase === 'finished' && view.result)
    return `영역 정산: ${areas(view, view.result.scores)}`;
  return view.standings ? `1라운드 결과: ${areas(view, view.standings)}` : '';
}

export const skippedNote = (view: Shown) =>
  view.skipped.length
    ? `움직일 말이 없어 차례를 건너뜀: ${view.skipped.map((id) => nameOf(view, id)).join(', ')}`
    : '';

export const RULES = [
  '네모 말은 상하좌우 한 방향으로 1~2칸 움직여요. 둥근 말은 1칸 움직이고, 원하면 왼쪽이나 오른쪽으로 꺾어 1칸 더 갈 수 있어요.',
  '다른 말이 있는 칸으로는 못 가고, 벽이 가로막은 쪽으로도 못 가요. 차례가 오면 말 하나를 꼭 옮겨야 해요.',
  '차례마다 90초 안에 말을 옮긴 뒤 그 말이 선 칸의 네 변 중 벽이 없는 한 곳에 벽을 세워요. 시간이 지나면 아무 변에나 벽이 세워져요.',
  '모든 사람의 말이 벽으로 서로 갈리면 그 자리에서 끝나요. 내 말이 들어 있는 영역의 칸 수를 더해 겨루고, 합이 같으면 가장 넓은 영역 하나를 비교해요.',
  '서로 다른 사람의 말이 같은 영역에 갇혀 아무도 움직일 수 없게 되면 더 나눌 수 없으니 그때도 끝나요. 그 영역은 누구의 땅도 아니에요.',
  '3인전에서는 네모 말과 둥근 말을 하나씩 쓰고, 한 사람당 한 번만 이동 경로의 벽 하나를 부수고 지나갈 수 있어요. 1등은 생존이 확정돼요.',
  '남은 두 사람은 네모 말 2개와 둥근 말 2개로 1대1을 해요. 둥근 말은 정해진 칸에서 시작하고, 3인전에서 더 넓었던 사람이 먼저 두며, 벽은 부술 수 없어요. 여기서 진 사람이 탈락해요.',
] as const;

/** The rules of the season 2 variant, as the game information shows them (GAMES-14). */
export const CLASSIC_RULES = [
  '말은 모두 한 종류예요. 차례마다 말 하나를 0~2칸 옮겨요. 2칸은 곧게 가거나 한 번 꺾을 수 있고, 다른 말이나 벽을 지나갈 수 없어요. 제자리에 두어도 돼요.',
  '옮긴 말이 선 칸의 네 변 중 벽이 없는 한 곳에 꼭 벽을 세워요. 판의 가장자리는 벽이에요. 90초가 지나면 말은 움직이지 않고, 아무 말 옆 빈 변에 벽이 세워져요.',
  '모든 사람의 말이 벽으로 서로 갈리면 끝나요. 내 말만 든 영역의 칸 수를 더해 겨루고, 같으면 가장 넓은 영역 하나를 비교하고, 그래도 같으면 공동 순위예요.',
  '서로 다른 사람의 말이 같은 영역에 갇혀 움직일 수 없게 되면 그때도 끝나요. 이때는 각자 자기 말이 선 칸만 세어요.',
  '2명은 말 네 개씩이에요. 두 개는 정해진 칸에서 시작하고 나머지는 A, B, B, A 순서로 놓아요. 벽 깨기는 없어요.',
  '3~4명은 말 두 개씩을 순서대로, 다시 거꾸로 놓아요. 한 사람당 한 번, 자기 말 옆의 벽 하나를 부수고 같은 차례에 말을 움직일 수 있어요.',
] as const;

/** What one press on a square does: select my pawn, send a move or a placement, or open the wall breaks to choose. */
export type Press =
  | { kind: 'none' }
  | { kind: 'select'; cell: number }
  | { kind: 'send'; action: WallAction }
  | { kind: 'choose'; options: Move[] };

export type WallAction =
  | { action: 'setup'; cell: number; kind?: Kind }
  | { action: 'move'; from: number; to: number; break?: string }
  | { action: 'wall'; edge: string };

export function press(
  view: Shown,
  self: string,
  selected: number | undefined,
  cell: number,
  kind: Kind | undefined,
): Press {
  if (view.activeId !== self) return { kind: 'none' };
  const piece = view.pieces.find((entry) => entry.cell === cell);
  if (view.phase === 'setup') {
    return piece
      ? { kind: 'none' }
      : { kind: 'send', action: { action: 'setup', cell, ...(kind ? { kind } : {}) } };
  }
  if (view.phase !== 'move') return { kind: 'none' };
  if (piece?.id === self) return { kind: 'select', cell };
  const options = view.moves.filter((move) => move.from === selected && move.to === cell);
  const free = options.find((option) => !option.break);
  if (free) {
    return { kind: 'send', action: { action: 'move', from: free.from, to: free.to } };
  }
  if (options.length) {
    return {
      kind: 'choose',
      options: [...new Map(options.map((move) => [move.break, move])).values()],
    };
  }
  return { kind: 'none' };
}

/** The move that breaks a wall on the way, as the legacy control sent it. */
export const breakAction = (move: Move): WallAction => ({
  action: 'move',
  from: move.from,
  to: move.to,
  ...(move.break ? { break: move.break } : {}),
});

/** The corner a round pawn turned at, when it did not travel in a straight line. */
export function corner(
  view: Pick<WallView, 'size' | 'walls' | 'pieces'>,
  from: number,
  to: number,
): number[] {
  const { size } = view;
  if (from % size === to % size || Math.floor(from / size) === Math.floor(to / size)) return [];
  const walls = new Set(view.walls);
  const taken = new Set(view.pieces.map((piece) => piece.cell));
  const turns = [
    Math.floor(from / size) * size + (to % size),
    Math.floor(to / size) * size + (from % size),
  ];
  const clear = (cell: number) =>
    !taken.has(cell) && !walls.has(edgeName(from, cell)) && !walls.has(edgeName(cell, to));
  const turned = turns.find(clear) ?? turns[0];
  return turned === undefined ? [] : [turned];
}

/** Which side of a wall a break mark is pressed on, so a press on the moving pawn never spends the break. */
export function breakSide(move: Move, size: number): 'wall-away-after' | 'wall-away-before' {
  const edge = move.break ?? '';
  const [a] = cellsOf(edge);
  const vertical = edgePlace(edge, size).vertical;
  const across = (cell: number) => (vertical ? cell % size : Math.floor(cell / size));
  return across(move.from) <= across(a) ? 'wall-away-after' : 'wall-away-before';
}

/** What changed between two drawings of the same round: the pawns that left, the pawns that came, the walls. */
export function changes(before: Shown, after: Shown) {
  const same = (a?: Pawn, b?: Pawn) => a?.id === b?.id && a?.kind === b?.kind && a !== undefined;
  const had = new Map(before.pieces.map((piece) => [piece.cell, piece]));
  const has = new Map(after.pieces.map((piece) => [piece.cell, piece]));
  const kept = new Set(after.walls);
  const old = new Set(before.walls);
  return {
    gone: before.pieces.filter((piece) => !same(piece, has.get(piece.cell))),
    come: after.pieces.filter((piece) => !same(piece, had.get(piece.cell))),
    built: after.walls.filter((wall) => !old.has(wall)),
    broken: before.walls.filter((wall) => !kept.has(wall)),
  };
}

/** One pawn that moved, as the gone and come lists show it. */
export function mover(delta: ReturnType<typeof changes>): { from: number; to: number } | undefined {
  const [gone] = delta.gone;
  const [come] = delta.come;
  if (delta.gone.length !== 1 || delta.come.length !== 1 || !gone || !come) return undefined;
  return gone.id === come.id && gone.kind === come.kind
    ? { from: gone.cell, to: come.cell }
    : undefined;
}
