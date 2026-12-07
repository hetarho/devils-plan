import { describe, expect, it } from 'vitest';
import {
  nextLead,
  phaseLabel,
  product,
  roundOrder,
  roundPips,
  sightings,
  soldPlaces,
  trackOf,
} from './gem-model.ts';
import type { GemSeat, GemTable, GemView } from './gem-model.ts';

// The decisions of Gem Black Market's screen (T172): the exchange order, which sightings went stale, who leads next
// and how a seat scored, read from small hand-made tables.

const seat = (id: string, extra: Partial<GemSeat> = {}): GemSeat => ({
  id,
  name: `이름${id}`,
  order: Number(id.slice(1)) + 1,
  points: 0,
  pieces: 1,
  lead: false,
  left: false,
  bidder: false,
  sealed: false,
  card: null,
  earn: null,
  bonus: 0,
  piece: false,
  ...extra,
});

function table(extra: Partial<GemTable> = {}): GemTable {
  return {
    round: 1,
    limit: 3,
    pass: 0,
    auction: 1,
    turnOf: 'p0',
    me: null,
    market: [{ card: null }, { card: null }, { card: null }, { card: null }],
    seats: [seat('p0'), seat('p1', { lead: true }), seat('p2')],
    history: [],
    deck: null,
    finals: null,
    ...extra,
  };
}

const view = (phase: GemView['phase'], inner: GemTable): GemView => ({
  title: '보석 암시장',
  phase,
  turn: 'trade/1/0',
  table: inner,
});

describe('the exchange order', () => {
  it('starts at the lead and wraps around the table', () => {
    expect(roundOrder(table()).map((each) => each.id)).toEqual(['p1', 'p2', 'p0']);
  });

  it('counts the exchanges of the pass being played and names who follows', () => {
    const first = trackOf(view('trade', table({ history: [] })));
    expect(first).toMatchObject({ reverse: false, inPass: 0, step: 1, total: 6 });
    expect(first.next?.id).toBe('p2');

    const history = Array.from({ length: 3 }, () => ({ text: '교환', pass: 0, actor: 'p1' }));
    const second = trackOf(view('trade', table({ pass: 1, history })));
    expect(second).toMatchObject({ reverse: true, inPass: 0, step: 4 });
    // The second pass runs the order backwards: p0 acts at step 4 and p2 follows.
    expect(second.next?.id).toBe('p2');
  });

  it('marks the exchange that starts the second pass', () => {
    const history = Array.from({ length: 2 }, () => ({ text: '교환', pass: 0, actor: 'p1' }));
    expect(trackOf(view('trade', table({ history }))).startsSecond).toBe(true);
  });
});

describe('what I saw', () => {
  const seen = (position: number, step: number, how: string) => ({
    position,
    kind: 1,
    value: 5,
    step,
    how,
  });

  it('keeps the latest sighting of a place and fades it once the place exchanged after it', () => {
    const history = [{ text: '교환', pass: 0, actor: 'p0', position: 2 }];
    const pins = sightings(
      table({
        history,
        me: {
          pieces: 1,
          canBid: false,
          card: null,
          isTurn: false,
          canMarket: false,
          canInspect: false,
          confirmed: false,
          buddy: null,
          notes: [],
          seen: [seen(2, 1, 'peek'), seen(2, 0, 'peek'), seen(1, 1, 'peek')],
        },
      }),
    );
    // A peek before exchange 1 is held after 0 exchanges: the exchange at place 2 came later.
    expect(pins.get('p2')?.stale).toBe(true);
    expect(pins.get('p1')?.stale).toBe(false);
  });

  it('follows a seat by its exchanges as actor or target', () => {
    const history = [{ text: '교환', pass: 0, actor: 'p1', target: 'p2' }];
    const pins = sightings(
      table({
        history,
        me: {
          pieces: 1,
          canBid: false,
          card: null,
          isTurn: false,
          canMarket: false,
          canInspect: false,
          confirmed: false,
          buddy: null,
          notes: [],
          seen: [{ seat: 'p2', kind: 0, value: 3, step: 0, how: 'turn' }],
        },
      }),
    );
    expect(pins.get('sp2')?.stale).toBe(true);
  });
});

describe('the round end', () => {
  it('lets the −6 trap lead, then the −4 trap, else keeps the lead', () => {
    const trap = (value: number) => ({ kind: 4, value });
    expect(
      nextLead(table({ seats: [seat('p0', { card: trap(-6) }), seat('p1', { lead: true })] }))?.id,
    ).toBe('p0');
    expect(
      nextLead(
        table({
          seats: [seat('p0', { card: trap(-4) }), seat('p1', { lead: true, card: trap(-6) })],
        }),
      )?.id,
    ).toBe('p1');
    expect(nextLead(table())?.id).toBe('p1');
  });

  it('explains a score only when the buyers give the number the server counted', () => {
    const market = [
      { card: { kind: 1, value: 4 } },
      { card: { kind: 2, value: 1 } },
      { card: { kind: 1, value: 2 } },
      { card: { kind: 1, value: 9 } },
    ];
    const gold = seat('p0', { card: { kind: 1, value: 5 }, earn: 10 });
    const inner = table({ market, seats: [gold] });
    // The bin (place 3) never counts: two buyer trays hold gold.
    expect(product(inner, gold)).toEqual({ trap: false, buyers: [0, 2] });
    expect(product(inner, { ...gold, earn: 15 })).toBeNull();
    const bomb = seat('p1', { card: { kind: 4, value: -4 }, earn: -4 });
    expect(product(inner, bomb)).toEqual({ trap: true, buyers: [] });
    expect(soldPlaces(view('round-end', table({ market, seats: [gold] })))).toEqual(
      new Set([0, 2]),
    );
    expect(soldPlaces(view('trade', table({ market, seats: [gold] })))).toEqual(new Set());
  });
});

describe('the header', () => {
  it('names the phase, the pass and whose turn it is', () => {
    expect(phaseLabel(view('bid', table({ auction: 2 })))).toBe('선 플레이어 경매 · 재경매 1회차');
    expect(phaseLabel(view('trade', table({ pass: 1, turnOf: 'p2' })))).toBe(
      '1라운드 · 2차 교환 (역순) · 이름p2 님 차례',
    );
    expect(phaseLabel(view('round-end', table({ round: 2 })))).toBe('2라운드 정산');
    expect(phaseLabel(view('finished', table()))).toBe('최종 결과');
  });

  it('lights past rounds, the one in play, and none while the lead is auctioned', () => {
    expect(roundPips(view('trade', table({ round: 2 })))).toEqual(['past', 'now', 'later']);
    expect(roundPips(view('bid', table({ round: 1 })))).toEqual(['later', 'later', 'later']);
    expect(roundPips(view('finished', table()))).toEqual(['past', 'past', 'past']);
  });
});
