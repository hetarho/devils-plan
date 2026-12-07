import type { RoomView } from '@archive/contracts';

// What Gem Black Market's screen decides from the table a seat is sent, as plain data (GAMES-16, DESIGN-7): the
// exchange order of a round, the cards I saw and whether they went stale, who leads next, how a seat scored and the
// lines of the header. Ported from the legacy gems-view.js; the wording is the legacy wording. The room view checks
// this payload at the socket (packages/contracts/src/games/gem-exchange.ts); this is the shape the screen reads.

export const KINDS = ['다이아', '금', '은', '동', '폭탄'] as const;
/** The buyer trays of the market; the fourth place is the bin. */
export const BUYERS = 3;

export interface GemCard {
  kind: number;
  value: number;
}
export interface Sighting {
  seat?: string;
  position?: number;
  kind: number;
  value: number;
  step: number;
  how: string;
}
/** A sighting with the number of exchanges the record held when it was made, and whether the place changed since. */
export interface Pin extends Sighting {
  after: number;
  stale: boolean;
}
export interface GemMe {
  pieces: number;
  canBid: boolean;
  card: GemCard | null;
  isTurn: boolean;
  canMarket: boolean;
  canInspect: boolean;
  confirmed: boolean;
  buddy: string | null;
  notes: string[];
  seen: Sighting[];
}
export interface GemSeat {
  id: string;
  name: string;
  order: number;
  points: number;
  pieces: number;
  lead: boolean;
  left: boolean;
  bidder: boolean;
  sealed: boolean;
  card: GemCard | null;
  earn: number | null;
  bonus: number;
  piece: boolean;
}
export interface HistoryEntry {
  text: string;
  pass: number;
  actor: string;
  target?: string;
  position?: number;
}
export interface FinalRow {
  id: string;
  source: string;
  total: number;
  left: boolean;
  points: number;
  sourcePoints: number;
}
export interface GemTable {
  round: number;
  limit: number;
  pass: number;
  auction: number;
  turnOf: string | null;
  me: GemMe | null;
  market: { card: GemCard | null }[];
  seats: GemSeat[];
  history: HistoryEntry[];
  deck: number[][] | null;
  finals: FinalRow[] | null;
}
export type GemPhase = 'bid' | 'trade' | 'round-end' | 'finished';
/** The match view of the game: the contract's turn key and phase around the picture table. */
export interface GemView {
  title: string;
  phase: GemPhase;
  turn: string;
  help?: string | string[];
  table: GemTable;
}

/** What a seat sends: a sealed bid, a peek, an exchange with a seat or a market place, or the round confirmation. */
export type GemAction =
  | { type: 'bid'; amount: number }
  | { type: 'confirm' }
  | { type: 'inspect'; position: number }
  | { type: 'trade-seat'; target: string }
  | { type: 'trade-market'; position: number };

/** The game's table as the room view carries it, or undefined when the view holds another game's. */
export function gemOf(view: RoomView): GemView | undefined {
  const match = view.match;
  const table = match?.table as GemTable | undefined;
  if (!match || !table || !Array.isArray(table.seats)) return undefined;
  return match as unknown as GemView;
}

/**
 * My seat at the table: the engine names its seats by their place at the table, not by the room's player IDs, and a
 * name is unique in a room, so the seat that carries my name is mine. A viewer without a seat gets an empty ID.
 */
export function seatOf(view: RoomView, game: GemView): string {
  const me = view.players.find((player) => player.id === view.selfId);
  return (me && game.table.seats.find((seat) => seat.name === me.name)?.id) ?? '';
}

export const minus = (value: number | string) => String(value).replace('-', '−');

/** This round's exchange order: the base seat order from the round's lead. The second pass runs it backwards. */
export function roundOrder(table: GemTable): GemSeat[] {
  const start = Math.max(
    0,
    table.seats.findIndex((seat) => seat.lead),
  );
  return [...table.seats.slice(start), ...table.seats.slice(0, start)];
}

export const pinKey = (row: Pick<Sighting, 'position' | 'seat'>) =>
  row.position !== undefined ? `p${String(row.position)}` : `s${row.seat ?? ''}`;

/**
 * What I saw, one pin per place: the latest sighting of each market position and seat. A peek and the look at my own
 * card come before that turn's exchange. The pin goes stale once the record shows an exchange at that place after the
 * sighting. It never follows the card.
 */
export function sightings(table: GemTable): Map<string, Pin> {
  const pins = new Map<string, Pin>();
  for (const row of table.me?.seen ?? []) {
    const key = pinKey(row);
    const after = row.how === 'peek' || row.how === 'turn' ? row.step - 1 : row.step;
    const before = pins.get(key);
    if (!before || after >= before.after) pins.set(key, { ...row, after, stale: false });
  }
  for (const pin of pins.values()) {
    pin.stale = table.history
      .slice(pin.after)
      .some((entry) =>
        pin.position !== undefined
          ? entry.position === pin.position
          : entry.actor === pin.seat || entry.target === pin.seat,
      );
  }
  return pins;
}

/** Who leads the next round: the seat holding the −6 trap, else the one holding the −4 trap, else the lead stays. */
export function nextLead(table: GemTable): GemSeat | undefined {
  const holder = (value: number) =>
    table.seats.find((seat) => seat.card?.kind === 4 && seat.card.value === value);
  return holder(-6) ?? holder(-4) ?? table.seats.find((seat) => seat.lead);
}

export interface Product {
  trap: boolean;
  buyers: number[];
}

/**
 * How a seat scored at the round end, from the open cards: the number times the buyers of the same kind; a trap costs
 * its number. Answers null when that does not give the score the server counted.
 */
export function product(table: GemTable, seat: GemSeat): Product | null {
  const card = seat.card;
  if (!card) return null;
  if (card.kind === 4) return seat.earn === card.value ? { trap: true, buyers: [] } : null;
  const buyers = table.market
    .slice(0, BUYERS)
    .flatMap((slot, position) => (slot.card?.kind === card.kind ? [position] : []));
  return seat.earn === card.value * buyers.length ? { trap: false, buyers } : null;
}

/** The buyer places some seat scored from at the round end. */
export function soldPlaces(view: GemView): Set<number> {
  return new Set(
    view.phase === 'round-end'
      ? view.table.seats.flatMap((seat) => product(view.table, seat)?.buyers ?? [])
      : [],
  );
}

export const placeName = (position: number) =>
  position < BUYERS ? `구매자 ${String(position + 1)}` : '휴지통';

export const nameOf = (table: GemTable, id: string | null) =>
  table.seats.find((seat) => seat.id === id)?.name ?? '';

/** The phase line over the table. */
export function phaseLabel(view: GemView): string {
  const { table } = view;
  if (view.phase === 'bid')
    return `선 플레이어 경매${table.auction > 1 ? ` · 재경매 ${String(table.auction - 1)}회차` : ''}`;
  if (view.phase === 'trade')
    return `${String(table.round)}라운드 · ${table.pass ? '2차 교환 (역순)' : '1차 교환 (정순)'} · ${nameOf(table, table.turnOf)} 님 차례`;
  if (view.phase === 'round-end') return `${String(table.round)}라운드 정산`;
  return '최종 결과';
}

export const helpText = (view: GemView) =>
  Array.isArray(view.help) ? view.help.join('\n') : (view.help ?? '');

/** The pips of the rounds: past, the one being played, and those to come. */
export function roundPips(view: GemView): ('past' | 'now' | 'later')[] {
  const { table } = view;
  return Array.from({ length: table.limit }, (_, index) => {
    const round = index + 1;
    if (round < table.round || view.phase === 'finished') return 'past';
    return round === table.round && view.phase !== 'bid' ? 'now' : 'later';
  });
}

export interface Track {
  order: GemSeat[];
  reverse: boolean;
  trading: boolean;
  /** How many seats have exchanged in the pass being played. */
  inPass: number;
  step: number;
  total: number;
  /** The seat that exchanges after the one acting now, while trading. */
  next: GemSeat | undefined;
  /** The exchange that ends the first pass: the next one starts the second. */
  startsSecond: boolean;
}

/** The exchange order of the round as pawns: who has exchanged, who acts and who follows. */
export function trackOf(view: GemView): Track {
  const { table } = view;
  const order = roundOrder(table);
  const count = order.length;
  const total = count * 2;
  const done = Math.min(table.history.length, total);
  const trading = view.phase === 'trade';
  const run = [...order, ...[...order].reverse()];
  const reverse = trading ? Boolean(table.pass) : false;
  return {
    order,
    reverse,
    trading,
    inPass: trading ? done - (reverse ? count : 0) : count,
    step: trading ? done + 1 : total,
    total,
    next: trading ? run[done + 1] : undefined,
    startsSecond: done + 1 === count,
  };
}

/** The sentence under the card in my hand. */
export function handHint(me: GemMe): string {
  if (!me.card) return '내 카드는 내 차례에만 확인할 수 있어요.';
  if (!me.isTurn) return '모든 카드를 공개했어요.';
  return me.canMarket
    ? '다른 참가자, 구매자 칸, 휴지통 중 한 장과 꼭 교환해야 해요.'
    : '폭탄은 다른 참가자의 카드와만 교환할 수 있어요.';
}

export const manitoNote = (buddy: string) =>
  `내 승점은 ${buddy} 님의 최종 승점에 곱해져요. 내 승점에 누구의 점수가 곱해지는지는 끝날 때 공개돼요.`;

/** The state word under a seat once the cards are dealt. */
export function seatState(table: GemTable, seat: GemSeat): string {
  if (seat.left) return '자리 비움';
  if (seat.id === table.turnOf) return '교환 차례';
  return seat.lead ? '선 플레이어' : '';
}

/** How many of the notebook's lines the table shows; the rest opens in the sheet. */
export const RECENT_NOTES = 3;

/** The label of the confirmation at a round's end. */
export const confirmLabel = (table: GemTable) =>
  table.round >= table.limit ? '최종 결과 보기' : '다음 라운드로';

/** The state word of a seat during the bid. */
export const bidState = (seat: GemSeat) =>
  !seat.bidder ? '재경매 대상 아님' : seat.sealed ? '입찰 봉인' : '입찰 중';

/** The words of one pin: when I saw the card. */
export const pinWhen = (row: Pick<Sighting, 'step'>) =>
  row.step ? `${String(row.step)}번째 교환 때` : '처음 받을 때';
