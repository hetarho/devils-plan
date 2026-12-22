// The screen entry reads these from select.ts, so the model stays out of the first download (ARCH-10).
export { circuitOf, seatOf } from './select.ts';

// What Russian Roulette's screen decides from the table a seat is sent, as plain data (GAMES-9, DESIGN-7): what this
// viewer has learned about each tile, where each seat and tile sits on the ring, what a press sends and the lines
// of the shared history. Ported from the legacy roulette-view.js; the wording is the legacy wording. The room view
// checks this payload at the socket (packages/contracts/src/games/circuit.ts); this is the shape the screen reads.

/** Tiles sit on a circle at this share of the ring's width from its centre, in percent of the ring. */
export const TILE_RADIUS = 34;

/** The ending opens a tile every step, from a short start; a tile shows its face this long after it starts to turn. */
export const OPENING_STEP = 160;
export const OPENING_START = 200;
export const FACE_SHOWS = 230;

export interface CircuitTool {
  label: string;
  cost?: number | undefined;
  pair?: boolean | undefined;
  steps?: number | undefined;
  min?: number | undefined;
  max?: number | undefined;
}
export interface CircuitEvent {
  turn: number;
  actor: string;
  name: string;
  label: string;
  tool?: string | undefined;
  timedOut?: boolean | undefined;
  tiles?: { tile: number; penalty: boolean }[] | undefined;
  amount?: number | undefined;
  swapped?: boolean | undefined;
  forfeited?: boolean | undefined;
  pair?: number[] | undefined;
}
export interface CircuitSeat {
  id: string;
  name: string;
  bot: boolean;
  position: number;
  tile: number;
}
export interface CircuitView {
  credits?: number | undefined;
  activeId: string | null;
  round: number;
  tileCount: number;
  penaltyCount: number;
  exhaustionLimit: number;
  positions: number[];
  turn: number;
  dueAt: number;
  choosing: boolean;
  tools: Record<string, CircuitTool>;
  seats: CircuitSeat[];
  log: CircuitEvent[];
  opened?: { tile: number; id: string | null; penalty: boolean }[] | undefined;
  result: { id: string; survived: boolean }[] | null;
}

/** What a seat sends: a tool with the first tile of a pair, or the credits put into the shared pool. */
export interface CircuitAction {
  tool: string;
  tile?: number;
  amount?: number;
}

/**
 * The key an action echoes so a late one is refused without replaying (PLAY-8). The engine state has no phase or
 * round, so the room's `<phase>/<round>/<turn>` key reads `/0/<turn>`.
 */
export const turnKey = (circuit: Pick<CircuitView, 'turn'>) => `/0/${String(circuit.turn)}`;

/** The legacy value of a press: the pair tool or the exchange choice names a tile, the pool names its credits. */
export function actionFor(
  circuit: Pick<CircuitView, 'choosing'>,
  tool: string,
  tile: number | undefined,
  amount: number,
): CircuitAction {
  if (circuit.choosing) return tile === undefined ? { tool } : { tool, tile };
  if (tool === 'swap') return { tool, amount };
  return tile === undefined ? { tool } : { tool, tile };
}

/**
 * What this viewer has seen: public checks, their own private checks, and the tiles they exchanged themselves.
 * Another player's hidden exchange can make a record stale.
 */
export function records(circuit: Pick<CircuitView, 'log'>): Map<number, boolean> {
  const known = new Map<number, boolean>();
  for (const event of circuit.log) {
    for (const { tile, penalty } of event.tiles ?? []) known.set(tile, penalty);
    if (!event.pair) continue;
    const [first, second] = event.pair;
    if (first === undefined || second === undefined) continue;
    const moved: [number, boolean | undefined][] = [
      [first, known.get(second)],
      [second, known.get(first)],
    ];
    for (const [tile, penalty] of moved) {
      if (penalty === undefined) known.delete(tile);
      else known.set(tile, penalty);
    }
  }
  return known;
}

export interface Spot {
  x: number;
  y: number;
  upper: boolean;
  side: '' | 'east' | 'west';
}

/** A place on the ring, counted clockwise from the top, as a point in percent of the ring. */
export function spot(index: number, count: number): Spot {
  const radial = (index * 2 * Math.PI) / count - Math.PI / 2;
  const side = Math.cos(radial) > 0.2 ? 'east' : Math.cos(radial) < -0.2 ? 'west' : '';
  return {
    x: 50 + Math.cos(radial) * TILE_RADIUS,
    y: 50 + Math.sin(radial) * TILE_RADIUS,
    upper: Math.sin(radial) < -0.2,
    side,
  };
}

/** The seat leading a round moves one place clockwise each round, and the rest follow in seat order. */
export function actingOrder(
  circuit: Pick<CircuitView, 'seats' | 'round'>,
  seat: CircuitSeat,
): number {
  const count = circuit.seats.length;
  return ((seat.position - ((circuit.round - 1) % count) + count) % count) + 1;
}

export interface Arrow {
  d: string;
  mine: boolean;
  /** Where the dot sits for an arrow on a side lane. */
  start?: { x: string; y: string };
}

/**
 * While a rotation is chosen, an arrow runs from each tile to the place it will land. Arrows that would overlap run on
 * separate lanes inside and outside the tiles; the one landing on my seat is drawn brighter.
 */
export function arrows(
  count: number,
  steps: number | undefined,
  mine: number | undefined,
): Arrow[] {
  if (!steps || steps % count === 0) return [];
  const step = 360 / count;
  const lanes = steps === 1 ? [TILE_RADIUS] : [24, 44, TILE_RADIUS];
  const taken: [number, number][][] = lanes.map(() => []);
  const clash = ([a, b]: [number, number], [c, d]: [number, number]) =>
    [-360, 0, 360].some((shift) => a < d + shift - 0.01 && c + shift < b - 0.01);
  const out: Arrow[] = [];
  for (let index = 0; index < count; index += 1) {
    const span: [number, number] = [index * step, (index + steps) * step];
    const found = taken.findIndex((arcs) => arcs.every((arc) => !clash(arc, span)));
    const lane = found < 0 ? 0 : found;
    taken[lane]?.push(span);
    const radius = lanes[lane] ?? TILE_RADIUS;
    // On the tiles' own circle the arc starts and ends at the tile edges; on the side lanes beside the tiles.
    const trim = radius === TILE_RADIUS ? 17 : 5;
    const from = span[0] + trim;
    const to = span[1] - trim - (radius === TILE_RADIUS ? 0 : 3);
    const point = (angle: number) => {
      const radial = ((angle - 90) * Math.PI) / 180;
      return [
        (50 + Math.cos(radial) * radius).toFixed(2),
        (50 + Math.sin(radial) * radius).toFixed(2),
      ] as const;
    };
    const [fx, fy] = point(from);
    const [tx, ty] = point(to);
    out.push({
      d: `M ${fx} ${fy} A ${String(radius)} ${String(radius)} 0 ${to - from > 180 ? '1' : '0'} 1 ${tx} ${ty}`,
      mine: (index + steps) % count === mine,
      ...(radius !== TILE_RADIUS ? { start: { x: fx, y: fy } } : {}),
    });
  }
  return out;
}

/** How many places the ring turned between two drawings, or undefined when it did not turn as a whole. */
export function turnedBy(before: readonly number[], after: readonly number[]): number | undefined {
  const count = after.length;
  if (before.length !== count) return undefined;
  return Array.from({ length: count - 1 }, (_, index) => index + 1).find((steps) =>
    after.every((tile, index) => before[(index - steps + count) % count] === tile),
  );
}

/** One line of the shared history. */
export function eventText(event: CircuitEvent): string {
  const details: string[] = [];
  if (event.amount) details.push(`${String(event.amount)} 크레딧`);
  if (event.tool === 'swap') {
    details.push(
      event.swapped
        ? `${String(event.pair?.[0])}번과 ${String(event.pair?.[1])}번 교환 완료`
        : event.forfeited
          ? '교환권을 쓰지 못했어요'
          : '적립 완료 · 아직 교환할 수 없어요',
    );
  }
  if (event.tiles) {
    details.push(
      event.tiles
        .map(({ tile, penalty }) => `${String(tile)}번 ${penalty ? '벌점' : '안전'}`)
        .join(', '),
    );
  }
  if (event.timedOut) details.push('시간 종료');
  return event.label + (details.length ? ` · ${details.join(' · ')}` : '');
}

/** The cost a tool is weighed against: its price, or the range of the pool. */
export const costText = (tool: CircuitTool): string =>
  tool.cost !== undefined ? String(tool.cost) : `${String(tool.min)}~${String(tool.max)}`;
export const costOf = (tool: CircuitTool): number => tool.cost ?? tool.min ?? 0;

/** The line under the tools. */
export function hintText(
  circuit: Pick<CircuitView, 'choosing' | 'tileCount'>,
  tool: CircuitTool | undefined,
  tile: number | undefined,
): string {
  const next = tile === undefined ? undefined : (tile + 1) % circuit.tileCount;
  const chosen =
    tile === undefined || next === undefined
      ? '판에서 이어진 두 타일의 시작점을 고르세요.'
      : `${String(tile + 1)}번과 ${String(next + 1)}번 타일`;
  if (circuit.choosing) return `교환권을 얻었어요. ${chosen}`;
  if (!tool) return '사용할 도구를 고르세요.';
  if (tool.pair) return chosen;
  if (tool.steps) return `신호판을 시계 방향으로 ${String(tool.steps)}칸 돌려요.`;
  return '합이 6에 닿으면 내가 두 타일을 맞바꿔요.';
}

export const RULES = (
  circuit: Pick<CircuitView, 'tileCount' | 'penaltyCount' | 'exhaustionLimit' | 'seats'>,
) => [
  `타일 ${String(circuit.tileCount)}개 가운데 ${String(circuit.penaltyCount)}개가 숨은 벌점 타일이에요. 내 차례에는 도구 하나를 꼭 써야 하고, 크레딧이 없으면 자동으로 넘어가요. 1번 자리부터 시작해 한 바퀴가 끝날 때마다 시작 자리가 시계 방향으로 한 칸 옮겨 가요.`,
  '교환은 한 번에 1~3 크레딧을 몰래 적립해요. 모두가 적립한 합이 6에 닿는 순간 그 크레딧을 낸 사람이 이어진 두 타일의 내용을 맞바꾸고, 6을 넘긴 크레딧은 사라져요. 남의 비공개 확인과 교환 적립은 구분되지 않아요.',
  `${String(circuit.exhaustionLimit)}명이 크레딧을 다 쓰면 바로 끝나요. 1번 타일 자리부터 시계 방향으로 타일을 열고, 벌점 타일이 놓인 자리가 탈락이에요.${circuit.seats.length === 1 ? ' 혼자 연습할 때는 여섯 칸 신호판에서 빈자리로 벌점 타일을 보내면 돼요.' : ''}`,
];
