import type { RoomView } from '@archive/contracts';

// What Auction Bingo's screen decides from the table a seat is sent, as plain data (GAMES-16, DESIGN-7): which squares
// of a card sit on a finished line, the coins of a stack, the words on a lot, a seat and a phase. Ported from the
// legacy auction-view.js; the wording is the legacy wording. The room view checks this payload at the socket
// (packages/contracts/src/games/auction-mosaic.ts); this is the shape the screen reads.

export const SHAPES = ['원', '삼각', '별'] as const;
/** The bit masks of the eight bingo lines over the nine squares of the card (rows, columns, diagonals). */
export const LINES = [7, 56, 448, 73, 146, 292, 273, 84] as const;
/** The coin values, largest first, as the stack of a price is built. */
export const COIN_VALUES = [10, 5, 3, 2, 1] as const;
/** A stack of coins never draws more than this many pictures. */
export const STACK_MAX = 6;

export type AuctionPhase = 'tag' | 'auction' | 'announce' | 'finished';

export interface AuctionCoin {
  id: number;
  value: number;
  loaded: boolean;
}
export interface AuctionMe {
  shape: number | null;
  bid: number | null;
  dropped: boolean;
  canTag: boolean;
  bidding: boolean;
  coins: AuctionCoin[];
  pieces: number;
}
export interface AuctionFinal {
  mask: number;
  lines: number;
  cells: number;
  place: number;
  stock: number[];
  coins: number;
}
export interface AuctionSeat {
  id: string;
  name: string;
  shape: number | null;
  tagged: boolean;
  sealed: boolean;
  dropped: boolean;
  left: boolean;
  final: AuctionFinal | null;
}
export interface Lot {
  count: number;
  names: string[];
  cost: number | null;
  secret: boolean;
}
export interface RecordEntry {
  mine: { shape: number; bid: number } | null;
  lots: Lot[];
}
export interface AuctionTable {
  round: number;
  limit: number;
  card: number[];
  me: AuctionMe | null;
  seats: AuctionSeat[];
  record: RecordEntry[];
}
/** The match view of the game: the contract's turn key and phase around the picture table. */
export interface AuctionView {
  title: string;
  phase: AuctionPhase;
  turn: string;
  help?: string | string[];
  table: AuctionTable;
}

/** What a seat sends: name a shape, move a coin into or out of the bid tray, seal the bid, buy a coin, or give up. */
export type AuctionAction =
  | { type: 'tag'; shape: number }
  | { type: 'coin'; coin: number }
  | { type: 'bid' }
  | { type: 'redeem' }
  | { type: 'pass' };

/** The game's table as the room view carries it, or undefined when the view holds another game's. */
export function auctionOf(view: RoomView): AuctionView | undefined {
  const match = view.match;
  const table = match?.table as AuctionTable | undefined;
  if (!match || !table || !Array.isArray(table.card) || !Array.isArray(table.record)) {
    return undefined;
  }
  return match as unknown as AuctionView;
}

/**
 * My seat at the table: the engine names its seats by their place at the table, not by the room's player IDs, and a
 * name is unique in a room, so the seat that carries my name is mine. A viewer without a seat gets an empty ID.
 */
export function seatOf(view: RoomView, game: AuctionView): string {
  const me = view.players.find((player) => player.id === view.selfId);
  return (me && game.table.seats.find((seat) => seat.name === me.name)?.id) ?? '';
}

export const PHASE: Record<AuctionPhase, string> = {
  tag: '이름표 넣기',
  auction: '비공개 입찰',
  announce: '낙찰가 공개',
  finished: '최종 결과',
};

export const helpText = (view: AuctionView) =>
  Array.isArray(view.help) ? view.help.join(' ') : (view.help ?? '');

/** The squares of a card that sit on a finished line of the filled squares, as a mask. */
export function litMask(mask: number): number {
  return LINES.filter((line) => (mask & line) === line).reduce((all, line) => all | line, 0);
}

export const sumCoins = (coins: readonly { value: number }[]) =>
  coins.reduce((sum, coin) => sum + coin.value, 0);

/** The coin values a price is drawn with, largest first, at most `STACK_MAX` of them. */
export function stackOf(amount: number): number[] {
  const values: number[] = [];
  let rest = amount;
  for (const value of COIN_VALUES) {
    while (rest >= value && values.length < STACK_MAX) {
      values.push(value);
      rest -= value;
    }
  }
  return values;
}

/** The one coin a record cell shows beside a price: the largest value that fits it. */
export const recordCoin = (cost: number) => COIN_VALUES.find((value) => value <= cost) ?? 1;

/** The state of one round's pip in the track: past, the one being played, or still to come. */
export function roundState(view: AuctionView, round: number): 'past' | 'now' | undefined {
  const { table } = view;
  if (round < table.round || view.phase === 'finished') return 'past';
  return round === table.round ? 'now' : undefined;
}

/** The words on a seat's tag: what it is doing now, or the shape it named once the lots are shown. */
export function seatState(view: AuctionView, seat: AuctionSeat): string {
  if (seat.left) return '퇴장';
  if (seat.dropped) return '입찰 실패 · 최하위';
  if (view.phase === 'tag') return seat.tagged ? '이름표 넣음' : '고르는 중';
  if (view.phase === 'auction') return seat.sealed ? '입찰 봉인' : '입찰 중';
  return seat.shape === null ? '' : (SHAPES[seat.shape] ?? '');
}

/** Whether a seat's step of this phase is done (its tag is in, its bid is sealed). */
export const seatDone = (view: AuctionView, seat: AuctionSeat) =>
  view.phase === 'tag' ? seat.tagged : view.phase === 'auction' ? seat.sealed : false;

/** What a lot shows once its price is posted. A secret price shows no amount (the record holds none either). */
export function priceWords(
  lot: Lot,
  last: boolean,
): { words: string; secret: boolean; coin: number | null } {
  if (!lot.count) return { words: '경매 없음', secret: false, coin: null };
  if (lot.secret) return { words: last ? '비공개' : '최고가 · 비공개', secret: true, coin: null };
  if (lot.cost === null) return { words: '입찰 없음', secret: false, coin: null };
  return {
    words: last ? `${String(lot.cost)}원` : `낙찰가 ${String(lot.cost)}원`,
    secret: false,
    coin: lot.cost,
  };
}

/** The rule every bid rests on, kept beside my bid: the rounds left count this one. */
export const bidRule = (table: AuctionTable) =>
  `매 라운드 1원 이상 · 이번 포함 ${String(table.limit - table.round + 1)}라운드`;

/** What the tray says while no coin sits in it, or why nothing can be sealed. */
export function trayHint(me: AuctionMe): string | undefined {
  const loaded = me.coins.filter((coin) => coin.loaded);
  if (!me.coins.length) {
    return me.pieces
      ? '동전이 없어 봉인할 수 없어요. 피스를 1원으로 바꾸거나 입찰을 포기하세요.'
      : '동전이 없어 봉인할 수 없어요. 입찰을 포기하세요.';
  }
  return loaded.length ? undefined : '낼 동전을 눌러 담으세요. 낸 동전은 돌려받지 못해요.';
}

/** The seats best place first; a seat that dropped or left is last by the engine's own place. */
export const standing = (table: AuctionTable) =>
  table.seats
    .filter((seat): seat is AuctionSeat & { final: AuctionFinal } => seat.final !== null)
    .sort((a, b) => a.final.place - b.final.place);

export const placeWords = (seat: AuctionSeat & { final: AuctionFinal }) =>
  seat.dropped || seat.left ? '최하위' : `${String(seat.final.place)}위`;
