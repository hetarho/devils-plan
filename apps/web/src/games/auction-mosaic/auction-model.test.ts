import { describe, expect, it } from 'vitest';
import {
  bidRule,
  litMask,
  priceWords,
  recordCoin,
  roundState,
  seatDone,
  seatState,
  stackOf,
  standing,
  trayHint,
} from './auction-model.ts';
import type { AuctionMe, AuctionSeat, AuctionTable, AuctionView } from './auction-model.ts';

// The decisions of Auction Bingo's screen (T173): the lit lines of a card, a price's coins and words, a seat's state
// and the tray's hint, read from small hand-made tables.

const seat = (id: string, extra: Partial<AuctionSeat> = {}): AuctionSeat => ({
  id,
  name: `이름${id}`,
  shape: null,
  tagged: false,
  sealed: false,
  dropped: false,
  left: false,
  final: null,
  ...extra,
});

const table = (extra: Partial<AuctionTable> = {}): AuctionTable => ({
  round: 2,
  limit: 5,
  card: [0, 1, 2, 0, 1, 2, 0, 1, 2],
  me: null,
  seats: [seat('p0'), seat('p1')],
  record: [],
  ...extra,
});

const view = (phase: AuctionView['phase'], inner = table()): AuctionView => ({
  title: '경매 빙고',
  phase,
  turn: 'tag/2/0',
  table: inner,
});

const me = (extra: Partial<AuctionMe> = {}): AuctionMe => ({
  shape: null,
  bid: null,
  dropped: false,
  canTag: false,
  bidding: true,
  coins: [{ id: 0, value: 1, loaded: false }],
  pieces: 0,
  ...extra,
});

describe('the lit lines of a card', () => {
  it('lights only the squares of a finished line', () => {
    expect(litMask(0b000000111)).toBe(7);
    expect(litMask(0b000000101)).toBe(0);
    // the top row and the left column share the corner square
    expect(litMask(7 | 73)).toBe(7 | 73);
    expect(litMask(0)).toBe(0);
  });
});

describe('the coins of a price', () => {
  it('builds the stack from the largest coin, at most six', () => {
    expect(stackOf(10)).toEqual([10]);
    expect(stackOf(9)).toEqual([5, 3, 1]);
    expect(stackOf(3)).toEqual([3]);
    expect(stackOf(60)).toHaveLength(6);
  });

  it('shows one coin in the record: the largest that fits', () => {
    expect(recordCoin(7)).toBe(5);
    expect(recordCoin(1)).toBe(1);
    expect(recordCoin(0)).toBe(1);
  });
});

describe('the words of a lot', () => {
  const lot = { count: 1, names: ['가'], cost: 4, secret: false };
  it('says no auction when nobody named the lot', () => {
    expect(priceWords({ ...lot, count: 0 }, false).words).toBe('경매 없음');
  });
  it('shows no amount for a secret price', () => {
    expect(priceWords({ ...lot, secret: true }, false)).toEqual({
      words: '최고가 · 비공개',
      secret: true,
      coin: null,
    });
    expect(priceWords({ ...lot, secret: true }, true).words).toBe('비공개');
  });
  it('says no bid, or the price, with the coin to stack', () => {
    expect(priceWords({ ...lot, cost: null }, false).words).toBe('입찰 없음');
    expect(priceWords(lot, false)).toEqual({ words: '낙찰가 4원', secret: false, coin: 4 });
    expect(priceWords(lot, true).words).toBe('4원');
  });
});

describe('the rounds and the seats', () => {
  it('marks past rounds, the round being played, and the rest', () => {
    const game = view('tag');
    expect([1, 2, 3].map((round) => roundState(game, round))).toEqual(['past', 'now', undefined]);
    expect(roundState(view('finished'), 5)).toBe('past');
  });

  it('counts this round in the rounds left of the bid rule', () => {
    expect(bidRule(table())).toBe('매 라운드 1원 이상 · 이번 포함 4라운드');
  });

  it('words a seat by the phase and whether its step is done', () => {
    const named = seat('p0', { tagged: true, shape: 1 });
    expect(seatState(view('tag'), seat('p0'))).toBe('고르는 중');
    expect(seatState(view('tag'), named)).toBe('이름표 넣음');
    expect(seatDone(view('tag'), named)).toBe(true);
    expect(seatState(view('auction'), seat('p0', { sealed: true }))).toBe('입찰 봉인');
    expect(seatState(view('announce'), named)).toBe('삼각');
    expect(seatState(view('auction'), seat('p0', { dropped: true }))).toBe('입찰 실패 · 최하위');
    expect(seatState(view('auction'), seat('p0', { left: true }))).toBe('퇴장');
    expect(seatDone(view('announce'), named)).toBe(false);
  });
});

describe('the tray', () => {
  it('tells why nothing can be sealed, and what to do instead', () => {
    expect(trayHint(me({ coins: [] }))).toContain('입찰을 포기');
    expect(trayHint(me({ coins: [], pieces: 2 }))).toContain('피스를 1원으로');
    expect(trayHint(me())).toBe('낼 동전을 눌러 담으세요. 낸 동전은 돌려받지 못해요.');
    expect(trayHint(me({ coins: [{ id: 0, value: 1, loaded: true }] }))).toBeUndefined();
  });
});

describe('the final standing', () => {
  const final = (place: number) => ({
    mask: 0,
    lines: 0,
    cells: 0,
    place,
    stock: [0, 0, 0],
    coins: 0,
  });
  it('lists the best place first', () => {
    const rows = standing(
      table({
        seats: [
          seat('p0', { final: final(2) }),
          seat('p1', { final: final(1) }),
          seat('p2', { final: null }),
        ],
      }),
    );
    expect(rows.map((row) => row.id)).toEqual(['p1', 'p0']);
  });
});
