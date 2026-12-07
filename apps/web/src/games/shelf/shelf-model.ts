import type { RoomView } from '@archive/contracts';

// What Heavy 13's screen decides from the table a seat is sent, as plain data (GAMES-15, DESIGN-7): which stand a
// rock may go to, the pieces each seat's slot draws, the order the slots are read in, and the lines of the table.
// Ported from the legacy heavy-view.js; the wording is the legacy wording. The room view checks this payload at the
// socket (packages/contracts/src/games/shelf.ts); this is the shape the screen reads.

export const SHADES = ['적색', '녹색', '청색', '무지개'] as const;
/** The weight that topples a stand (games/heavy-table.mjs `capacity`). */
export const LIMIT = 13;
/** A stand this close to the limit carries a warning sign. */
export const NEAR = 3;
/** Round 8 starts the second set: a new hand is dealt and the stands keep their rocks. */
export const SECOND_SET = 8;
/** The rocks a stand draws; the rest are counted. */
export const VISIBLE_ROCKS = 8;
const WILD = 3;

// Frames of the heavy atlas: seven rocks (index = weight), three stands, four chips (index = tint), the first-player
// marker and the back of a rock card.
export const ATLAS = '/assets/matches/heavy-atlas.webp';
export const ROCK = 0;
export const STAND = 7;
export const CHIP = 10;
export const FIRST = 14;
export const CARD = 15;

export interface HeavyChoice {
  weight: number;
  tint: number;
}
export interface HeavySeat {
  id: string;
  name: string;
  bot: boolean;
  penalty: number;
  passed: boolean;
  departed: boolean;
  locked: boolean;
  chip?: number;
  choice?: HeavyChoice;
}
export interface HeavyPlaced {
  id: string;
  weight: number;
  tint: number;
  stack: number;
  round: number;
  penalty: number;
}
export interface HeavyResult {
  winners: string[];
  ranking: string[];
  scores: Record<string, number>;
  pieces: Record<string, number>;
}
export interface HeavyView {
  phase: 'select' | 'reveal' | 'place' | 'finished';
  turn: number;
  round: number;
  limit: number;
  stacks: number[][];
  placed: HeavyPlaced[];
  result: HeavyResult | null;
  dueAt: number | null;
  firstId: string;
  seats: HeavySeat[];
  activeId: string | null;
  forced: boolean;
  order: string[];
  inventory?: { chips: number[]; cards: number[] };
}

/** What a seat sends: commit a rock with a chip, pass once, or put the rock on a stand. */
export type HeavyAction =
  | { action: 'select'; weight: number; tint: number }
  | { action: 'pass' }
  | { action: 'place'; stack: number };

export const heavyOf = (view: RoomView): HeavyView | undefined =>
  view.heavy as HeavyView | undefined;

/**
 * My seat at the table: the engine names its seats by their place, not by the room's player IDs, and a name is
 * unique in a room, so the seat that carries my name is mine. A viewer without a seat gets an empty ID.
 */
export function seatOf(view: RoomView, heavy: HeavyView): string {
  const me = view.players.find((player) => player.id === view.selfId);
  return (me && heavy.seats.find((seat) => seat.name === me.name)?.id) ?? '';
}

/** The key an action echoes so a late one is refused without replaying (PLAY-8): `<phase>/<round>/<turn>`. */
export const turnKey = (heavy: Pick<HeavyView, 'phase' | 'round' | 'turn'>) =>
  `${heavy.phase}/${String(heavy.round)}/${String(heavy.turn)}`;

export const total = (stack: readonly number[]) => stack.reduce((sum, stone) => sum + stone, 0);

/** The seat's own row of the table, or undefined for a spectator. */
export const seatById = (heavy: HeavyView, id: string): HeavySeat | undefined =>
  heavy.seats.find((seat) => seat.id === id);

/** A rock goes to the stand of its chip's colour; the rainbow chip goes to any. */
export function canPlace(heavy: HeavyView, selfId: string, index: number): boolean {
  const tint = seatById(heavy, selfId)?.choice?.tint;
  return (
    heavy.phase === 'place' &&
    heavy.activeId === selfId &&
    tint !== undefined &&
    (tint === index || tint === WILD)
  );
}

export interface RackModel {
  index: number;
  sum: number;
  /** The newest rock first, at most {@link VISIBLE_ROCKS}. */
  top: number[];
  more: number;
  near: boolean;
  label: string;
  caption: string;
}

/** A stand: its newest rocks, its total against the limit and its words. */
export function rackOf(stack: readonly number[], index: number): RackModel {
  const sum = total(stack);
  const top = stack.slice(-VISIBLE_ROCKS).reverse();
  return {
    index,
    sum,
    top,
    more: Math.max(0, stack.length - top.length),
    near: sum >= LIMIT - NEAR,
    label: `${SHADES[index] ?? ''} 받침대 · 무게 합 ${String(sum)}`,
    caption: `${SHADES[index] ?? ''} · 바위 ${String(stack.length)}개`,
  };
}

export interface BetPieces {
  rock?: number;
  card: boolean;
  chip?: number;
}

/**
 * What a seat has bet this round, as pieces: a face-down card once it has locked (my own rock face up), the chip on
 * it from the reveal, then the rock itself. Pictures only: the words stay in the seat's text.
 */
export function betPieces(heavy: HeavyView, seat: HeavySeat, mine: boolean): BetPieces {
  const faceUp = heavy.phase === 'place' || (mine && seat.choice !== undefined);
  const tint = seat.choice?.tint ?? seat.chip;
  return {
    ...(faceUp && seat.choice ? { rock: seat.choice.weight } : {}),
    card: !(faceUp && seat.choice) && seat.locked,
    ...(tint !== undefined && (heavy.phase !== 'select' || mine) ? { chip: tint } : {}),
  };
}

export interface SlotModel {
  seat: HeavySeat;
  /** Where the slot keeps its place on the table whatever order it is read in. */
  order: number;
  number: number;
  mine: boolean;
  current: boolean;
  first: boolean;
  bet: BetPieces;
  /** A seat that has already placed its rock this round: its bet is dimmed. */
  done: boolean;
  /** The rank at the end, "1위". */
  rank?: string;
  hint?: string;
  note?: string;
  pieces?: number;
  chipLabel?: string;
}

/** The seats in the order they are read: placing order while placing, rank order at the end, else seat order. */
export function seatOrder(heavy: HeavyView): string[] {
  if (heavy.phase === 'finished' && heavy.result) return heavy.result.ranking;
  if (heavy.phase === 'place') {
    return [
      ...heavy.order,
      ...heavy.seats.filter((seat) => !heavy.order.includes(seat.id)).map((seat) => seat.id),
    ];
  }
  return heavy.seats.map((seat) => seat.id);
}

/** Each seat is a slot at the table: its bet as pieces, its name, its penalty and a line of state. */
export function slots(heavy: HeavyView, selfId: string): SlotModel[] {
  const placing = heavy.phase === 'place';
  const ranked = heavy.phase === 'finished' ? heavy.result : null;
  // This round's placing order: who has placed, then who is still to place.
  const queue = placing
    ? [
        ...heavy.placed.filter((event) => event.round === heavy.round).map((event) => event.id),
        ...heavy.order,
      ]
    : [];
  return seatOrder(heavy).flatMap((id, index) => {
    const seat = seatById(heavy, id);
    if (!seat) return [];
    const mine = id === selfId;
    const slot: SlotModel = {
      seat,
      order: heavy.seats.indexOf(seat),
      number: heavy.seats.indexOf(seat) + 1,
      mine,
      current: id === heavy.activeId,
      first: !ranked && id === heavy.firstId,
      bet: { card: false },
      done: false,
    };
    if (ranked) {
      slot.rank = ranked.winners.includes(id) ? '1위' : `${String(index + 1)}위`;
      const pieces = ranked.pieces[id];
      if (pieces) slot.pieces = pieces;
    }
    if (seat.departed) {
      slot.note = '나감';
    } else if (!ranked) {
      slot.bet = betPieces(heavy, seat, mine);
      if (heavy.phase === 'select') slot.hint = seat.locked ? '제출 완료' : '고르는 중';
      else if (heavy.phase === 'reveal') slot.hint = SHADES[seat.chip ?? 0] ?? '';
      else if (placing) {
        slot.note = `${String(queue.indexOf(id) + 1)}번째`;
        if (heavy.order.includes(id)) {
          if (seat.choice) {
            slot.chipLabel = `${SHADES[seat.choice.tint] ?? ''} 칩 · 무게 ${String(seat.choice.weight)}`;
          }
        } else {
          slot.done = true;
          slot.hint = '배치 완료';
        }
      }
    }
    return [slot];
  });
}

/** The records of the latest round with a placement, one line per rock. */
export function logLines(heavy: HeavyView): string[] {
  const latest = heavy.placed.at(-1)?.round;
  const round = heavy.placed.filter((event) => event.round === latest);
  if (!round.length) return [];
  return [
    `${String(latest)}라운드 배치 기록`,
    ...round.map((event, index) => {
      const name = seatById(heavy, event.id)?.name ?? '';
      const tail = event.penalty
        ? ` · 바위 ${String(event.penalty)}개 수거, 벌점 +${String(event.penalty)}`
        : '';
      return `${String(index + 1)}. ${name} · ${event.tint === WILD ? '무지개 칩으로 ' : ''}${SHADES[event.stack] ?? ''}에 무게 ${String(event.weight)}${tail}`;
    }),
  ];
}

/** The line above the stands: the round and whose turn it is. */
export function turnLine(heavy: HeavyView, selfId: string): string {
  if (heavy.phase === 'finished') return '벌점 정산';
  const active = heavy.activeId ? seatById(heavy, heavy.activeId) : undefined;
  const state = active
    ? active.id === selfId
      ? '내 차례'
      : `${active.name} 차례`
    : heavy.phase === 'reveal'
      ? '색 칩 공개'
      : '비공개 선택';
  return `${String(heavy.round)} / ${String(heavy.limit)}라운드 · ${state}`;
}

export type TrayKind =
  'finished' | 'spectator' | 'choose' | 'waiting' | 'reveal' | 'forced' | 'place' | 'idle';

/** Which of my moves the tray offers now. */
export function trayKind(heavy: HeavyView, selfId: string): TrayKind {
  if (heavy.phase === 'finished') return 'finished';
  const mine = seatById(heavy, selfId);
  if (!mine || mine.departed) return 'spectator';
  if (heavy.phase === 'select') return mine.locked ? 'waiting' : 'choose';
  if (heavy.phase === 'reveal') return 'reveal';
  if (heavy.activeId === selfId) return heavy.forced ? 'forced' : 'place';
  return 'idle';
}

/** A rock may pass once, and only while another seat is still to place. */
export const canPass = (heavy: HeavyView, selfId: string): boolean => {
  const mine = seatById(heavy, selfId);
  return Boolean(mine) && !mine?.passed && heavy.order.length > 1;
};

/** A press on "lock" needs a rock and a chip I still hold. */
export const canLock = (weight: number | undefined, tint: number | undefined): boolean =>
  weight !== undefined && tint !== undefined;

/** The new set is dealt when round 8 opens its choice. */
export const redealt = (before: HeavyView | undefined, next: HeavyView): boolean =>
  Boolean(
    before && before.round < SECOND_SET && next.round === SECOND_SET && next.phase === 'select',
  );

/** The latest rock set down, when the table drew it for the first time. */
export function newPlacement(
  before: HeavyView | undefined,
  next: HeavyView,
): HeavyPlaced | undefined {
  const event = next.placed.at(-1);
  const was = before?.placed.at(-1);
  if (!event || !before) return undefined;
  if (
    JSON.stringify(was) === JSON.stringify(event) &&
    before.placed.length === next.placed.length
  ) {
    return undefined;
  }
  return event;
}

export const RULES = [
  '모두 3분 안에 바위 카드 한 장과 색 칩 하나를 몰래 내요. 색 칩을 먼저 공개하고 이어서 바위 카드를 공개해요.',
  '무지개 칩을 낸 사람이 가장 먼저, 그다음은 무거운 바위부터 놓아요. 같은 조건이면 선 표식을 가진 자리부터 시계 방향이에요. 무지개 칩은 놓을 차례에 받침대를 골라요.',
  '라운드마다 내 바위가 놓일 차례에 한 번 패스할 수 있어요. 패스한 바위는 나머지가 모두 놓인 뒤에, 먼저 패스한 사람이 가장 나중에 놓여요.',
  '바위를 올려 합이 13 이상이 되면 그 전에 쌓여 있던 바위를 모두 거두고 그 개수만큼 벌점을 받아요. 방금 올린 바위는 남아요. 마지막으로 벌점을 받은 사람이 다음 라운드의 선이에요.',
  '7라운드가 끝나면 카드와 칩을 한 벌 새로 받고, 받침대는 그대로 둔 채 14라운드까지 해요. 벌점이 적을수록 순위가 높고, 벌점이 같으면 더 최근에 벌점을 받은 사람이 아래예요.',
] as const;
