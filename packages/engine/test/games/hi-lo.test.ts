import { describe, expect, it } from 'vitest';
import { BOT_LEVEL_IDS, type BotLevel } from '../../src/bots.ts';
import { BROADCAST_ROUNDS, GAME_BY_ID, gameOrigin } from '../../src/catalog.ts';
import engine, {
  allEquations,
  buildDeck,
  evaluate,
  HI_LO,
  HI_LO_LEVELS,
  type Card,
  type HiLoAction,
  type HiLoSeat,
  type HiLoState,
  type Tier,
} from '../../src/games/hi-lo.ts';
import { GAME_LEVELS } from '../../src/levels.ts';
import { loadEngine } from '../../src/registry.ts';
import { isRejection, type SeatInfo } from '../../src/types.ts';

import { expectGolden } from '../golden.ts';
import { asRecorded, goldenRecords, recordName } from './replay.ts';

describe('hi-lo golden records', () => {
  it.each(goldenRecords('hi-lo').map((record) => [recordName(record), record] as const))(
    'reproduces %s',
    (_name, record) => {
      expectGolden(asRecorded(engine), record);
    },
  );
});

const seatsOf = (count: number, level?: BotLevel): SeatInfo[] =>
  Array.from({ length: count }, (_, index) => ({
    name: `자리${String(index + 1)}`,
    bot: level !== undefined,
    ...(level && { botDifficulty: level }),
  }));

const accept = (state: HiLoState, seat: number, action: HiLoAction, now: number): HiLoState => {
  const result = engine.act(state, seat, action, now);
  if (isRejection(result)) throw new Error(result.reason);
  return result.state;
};
const refusal = (state: HiLoState, seat: number, action: unknown, now: number): string => {
  const result = engine.act(state, seat, action, now);
  if (!isRejection(result)) throw new Error('expected a refusal');
  return result.reason;
};
const seatAt = (state: HiLoState, index: number): HiLoSeat => {
  const seat = state.seats[index];
  if (!seat) throw new Error(`no seat ${String(index)}`);
  return seat;
};

const num = (value: number, tier: Tier = 'gold'): Card => ({
  id: `t${String(value)}${tier}`,
  kind: 'number',
  value,
  tier,
});
const op = (seat: number, kind: 'plus' | 'minus' | 'divide'): Card => ({
  id: `p${String(seat)}-${kind}`,
  kind,
});
const multiply = (index: number): Card => ({ id: `x${String(index)}`, kind: 'multiply' });
const root = (index: number): Card => ({ id: `r${String(index)}`, kind: 'root' });

/** A 곱하기 card at a deal asks its seat to discard: every such step takes the last card it may discard. */
function clearDiscards(state: HiLoState, now: number): HiLoState {
  let current = state;
  for (let guard = 0; current.phase === 'discard' && guard < 20; guard += 1) {
    const actor = current.actor ?? 0;
    const options = seatAt(current, actor).ops.filter((card) => card.kind !== 'divide');
    current = accept(current, actor, { type: 'discard', card: options.at(-1)?.id ?? '' }, now);
  }
  return current;
}

/** A table of humans whose first round sits at its first betting step with hands nobody is dealt by luck. */
function started(count: number, seed = 1): HiLoState {
  return clearDiscards(engine.create({}, seed, seatsOf(count), 0).state, 0);
}

/** Every seat still in checks through the two betting rounds until the equation window opens. */
function checkToEquations(state: HiLoState, now = 1000): HiLoState {
  let current = state;
  for (let guard = 0; guard < 40 && current.phase !== 'equation'; guard += 1) {
    current =
      current.phase === 'discard'
        ? clearDiscards(current, now)
        : accept(current, current.actor ?? 0, { type: 'check' }, now);
  }
  expect(current.phase).toBe('equation');
  return current;
}

/** Puts hand-built cards in a seat of an equation-stage state: its hidden card, open cards and the three operators. */
function deal(state: HiLoState, index: number, numbers: Card[], extra: Card[] = []): void {
  const seat = seatAt(state, index);
  const [hidden, ...open] = numbers;
  seat.hidden = hidden ?? null;
  seat.open = [...open, ...extra.filter((card) => card.kind === 'root')];
  seat.ops = [op(index, 'plus'), op(index, 'minus'), op(index, 'divide')];
}
const ids = (...cards: Card[]) => cards.map((card) => card.id);
const play = (
  state: HiLoState,
  seat: number,
  marker: 'high' | 'low',
  ...cards: Card[]
): HiLoState => accept(state, seat, { type: 'submit', marker, cards: ids(...cards) }, 2000);

/** Runs the match to its end by deadlines. */
function runOut(state: HiLoState, deadline: number | null): HiLoState {
  let current = state;
  let next = deadline;
  for (let guard = 0; next !== null && guard < 20_000; guard += 1) {
    const moved = engine.advance(current, next);
    current = moved.state;
    next = moved.deadline;
  }
  return current;
}

describe('hi-lo cards and equations', () => {
  it('builds the 52-card deck of GAMES-26', () => {
    const deck = buildDeck();
    expect(deck).toHaveLength(52);
    const numbers = deck.filter((card) => card.kind === 'number');
    expect(numbers).toHaveLength(44);
    expect(new Set(numbers.map((card) => card.value))).toEqual(
      new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
    );
    expect(deck.filter((card) => card.kind === 'root')).toHaveLength(4);
    expect(deck.filter((card) => card.kind === 'multiply')).toHaveLength(4);
    expect(new Set(deck.map((card) => card.id)).size).toBe(52);
  });

  it('evaluates × and ÷ before + and − with no grouping', () => {
    const [a, b, c, d] = [num(2), num(3), num(4), num(8)];
    expect(evaluate([a, op(0, 'plus'), b, multiply(1), c])).toBe(14);
    expect(evaluate([d, op(0, 'minus'), c, op(0, 'divide'), a])).toBe(6);
    expect(evaluate([d, op(0, 'divide'), c, op(0, 'divide'), a])).toBe(1);
    expect(evaluate([a, op(0, 'minus'), b, op(0, 'plus'), c])).toBe(3);
  });

  it('applies a root to the one number after it', () => {
    expect(evaluate([root(1), num(9), op(0, 'plus'), num(4)])).toBe(7);
    expect(evaluate([num(4), op(0, 'plus'), root(1), num(9)])).toBe(7);
    expect(evaluate([num(4), root(1), num(9)])).toBeNull();
    expect(evaluate([root(1), root(2), num(9)])).toBeNull();
    expect(evaluate([num(4), op(0, 'plus'), root(1)])).toBeNull();
  });

  it('refuses a division by zero and a sequence that does not alternate', () => {
    expect(evaluate([num(4), op(0, 'divide'), num(0)])).toBeNull();
    expect(evaluate([num(4), num(3)])).toBeNull();
    expect(evaluate([op(0, 'plus'), num(3)])).toBeNull();
    expect(evaluate([num(4), op(0, 'plus')])).toBeNull();
  });

  it('enumerates every ordering of a full hand, each card once', () => {
    const cards = [num(1), num(2), num(3), num(4), op(0, 'plus'), op(0, 'minus'), op(0, 'divide')];
    const list = allEquations(cards, true);
    expect(list).toHaveLength(24 * 6);
    for (const { tokens } of list) expect(tokens).toHaveLength(7);
    expect(allEquations([...cards, root(1)], true)).toHaveLength(24 * 6 * 4);
  });
});

describe('hi-lo dealing', () => {
  it('pays 1 chip, deals a hidden card and two open cards, and keeps four numbers and three operators', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      let state = engine.create({}, seed, seatsOf(4), 0).state;
      expect(state.seats.every((seat) => seat.chips === HI_LO.startChips - 1)).toBe(true);
      expect(state.pot).toBe(4);
      state = checkToEquations(state);
      const all = new Set<string>();
      for (const seat of state.seats) {
        const held = [seat.hidden, ...seat.open, ...seat.ops];
        expect(seat.hidden?.kind).toBe('number');
        const numbers = held.filter((card) => card?.kind === 'number');
        const ops = held.filter(
          (card) => card && ['plus', 'minus', 'multiply', 'divide'].includes(card.kind),
        );
        expect(numbers).toHaveLength(4);
        expect(ops).toHaveLength(3);
        // a seat never loses its 나누기 card and holds each card once
        expect(seat.ops.some((card) => card.kind === 'divide')).toBe(true);
        for (const card of held) {
          if (!card || card.id.startsWith('p')) continue;
          expect(all.has(card.id)).toBe(false);
          all.add(card.id);
        }
      }
    }
  });

  it('deals one more number for an open root and asks for a discard on an open 곱하기', () => {
    let roots = 0;
    let discards = 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const first = engine.create({}, seed, seatsOf(3), 0).state;
      if (first.phase === 'discard') {
        discards += 1;
        const seat = seatAt(first, first.actor ?? 0);
        expect(seat.ops.filter((card) => card.kind === 'multiply')).toHaveLength(1);
        // 나누기 is never discarded
        expect(
          refusal(
            first,
            first.actor ?? 0,
            { type: 'discard', card: `p${String(first.actor)}-divide` },
            0,
          ),
        ).toContain('나누기');
        const kept = accept(
          first,
          first.actor ?? 0,
          { type: 'discard', card: `p${String(first.actor)}-plus` },
          0,
        );
        const after = seatAt(kept, first.actor ?? 0);
        expect(after.ops.some((card) => card.id === `p${String(first.actor)}-plus`)).toBe(false);
        expect(after.ops.some((card) => card.kind === 'divide')).toBe(true);
        expect(after.ops.some((card) => card.kind === 'multiply')).toBe(true);
        expect(after.open.filter((card) => card.kind === 'number').length).toBeGreaterThanOrEqual(
          1,
        );
      }
      if (first.seats.some((seat) => seat.open.some((card) => card.kind === 'root'))) roots += 1;
    }
    expect(roots).toBeGreaterThan(0);
    expect(discards).toBeGreaterThan(0);
  });

  it('discards the dealt 곱하기 card when the discard step times out', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const first = engine.create({}, seed, seatsOf(3), 0);
      if (first.state.phase !== 'discard') continue;
      const actor = first.state.actor ?? 0;
      expect(first.deadline).toBe(HI_LO.stepMs);
      const moved = engine.advance(first.state, HI_LO.stepMs).state;
      expect(seatAt(moved, actor).ops.some((card) => card.kind === 'multiply')).toBe(false);
      expect(seatAt(moved, actor).ops).toHaveLength(3 - 0);
      return;
    }
    throw new Error('no seed dealt a 곱하기 card');
  });
});

describe('hi-lo betting', () => {
  it('allows a check only while nobody has bet and a fold only against a bet', () => {
    let state = started(3);
    const first = state.actor ?? 0;
    expect(refusal(state, first, { type: 'call' }, 100)).toBeTruthy();
    expect(refusal(state, first, { type: 'fold' }, 100)).toBeTruthy();
    state = accept(state, first, { type: 'raise', to: 2 }, 100);
    expect(state.bet).toBe(2);
    const second = state.actor ?? 0;
    expect(second).not.toBe(first);
    expect(refusal(state, second, { type: 'check' }, 100)).toBeTruthy();
    expect(refusal(state, first, { type: 'call' }, 100)).toBeTruthy();
    state = accept(state, second, { type: 'call' }, 100);
    expect(seatAt(state, second).put).toBe(2);
    state = accept(state, state.actor ?? 0, { type: 'fold' }, 100);
    expect(state.pending.length).toBe(0);
  });

  it('caps a raise at the fewest chips among the seats in the round', () => {
    const state = started(3);
    seatAt(state, 1).chips = 5;
    // the cap is read when the betting round opens, so rebuild the round with the short stack
    const rebuilt = engine.create({}, 3, seatsOf(3), 0).state;
    seatAt(rebuilt, 1).chips = 5;
    seatAt(rebuilt, 0).chips = 15;
    expect(state.cap).toBe(HI_LO.startChips - 1);
    const limited = JSON.parse(JSON.stringify(rebuilt)) as HiLoState;
    limited.cap = Math.min(...limited.seats.map((seat) => seat.chips));
    expect(limited.cap).toBe(5);
    const actor = limited.actor ?? 0;
    expect(refusal(limited, actor, { type: 'raise', to: 6 }, 100)).toContain('5칩');
    expect(accept(limited, actor, { type: 'raise', to: 5 }, 100).bet).toBe(5);
    expect(refusal(limited, actor, { type: 'raise', to: 0 }, 100)).toBeTruthy();
    expect(refusal(limited, actor, { type: 'raise', to: 2.5 }, 100)).toBeTruthy();
  });

  it('checks at the 60-second time-out when it may and folds when it may not', () => {
    const state = started(3);
    expect(engine.advance(state, 0).deadline).toBe(HI_LO.stepMs);
    const first = state.actor ?? 0;
    const bet = accept(state, first, { type: 'raise', to: 3 }, 1000);
    const timedOut = engine.advance(bet, 1000 + HI_LO.stepMs).state;
    expect(seatAt(timedOut, bet.actor ?? 0).folded).toBe(true);
    const idle = engine.advance(state, HI_LO.stepMs).state;
    expect(seatAt(idle, first).folded).toBe(false);
    expect(idle.actor).not.toBe(first);
  });

  it('gives the pot to the last seat in when the others fold, with no equation', () => {
    let state = started(3);
    state = accept(state, state.actor ?? 0, { type: 'raise', to: 4 }, 100);
    state = accept(state, state.actor ?? 0, { type: 'fold' }, 100);
    state = accept(state, state.actor ?? 0, { type: 'fold' }, 100);
    expect(state.phase).toBe('reveal');
    const winner = state.last?.whole;
    expect(winner).toBeTruthy();
    const seat = state.seats.find((row) => row.id === winner);
    expect(seat?.chips).toBe(HI_LO.startChips - 1 - 4 + (3 + 4));
    expect(state.last?.byFold).toBe(true);
  });

  it('answers a raise from the seat after the raiser in table order, again after a re-raise (T329)', () => {
    let state = started(4);
    expect(state.round).toBe(1);
    expect(state.actor).toBe(0);
    state = accept(state, 0, { type: 'check' }, 100);
    state = accept(state, 1, { type: 'raise', to: 2 }, 100);
    // seat 2 answers first, not seat 0 that checked before the raise
    expect(state.pending).toEqual([2, 3, 0]);
    expect(state.actor).toBe(2);
    state = accept(state, 2, { type: 'raise', to: 3 }, 100);
    expect(state.pending).toEqual([3, 0, 1]);
    const order: number[] = [];
    while (state.phase === 'bet' && state.betting === 1) {
      const actor = state.actor ?? -1;
      order.push(actor);
      state = accept(state, actor, { type: 'call' }, 100);
    }
    expect(order).toEqual([3, 0, 1]);
    expect(state.seats.map((seat) => seat.chips)).toEqual([16, 16, 16, 16]);
  });

  it('opens a second betting round after the third open card', () => {
    let state = started(2);
    for (const seat of state.seats)
      expect(seat.open).toHaveLength(2 + (seat.open.length > 2 ? 0 : 0));
    state = accept(state, state.actor ?? 0, { type: 'check' }, 100);
    state = accept(state, state.actor ?? 0, { type: 'check' }, 100);
    while (state.phase === 'discard') {
      const actor = state.actor ?? 0;
      const options = seatAt(state, actor).ops.filter((card) => card.kind !== 'divide');
      state = accept(state, actor, { type: 'discard', card: options.at(-1)?.id ?? '' }, 100);
    }
    expect(state.phase).toBe('bet');
    expect(state.betting).toBe(2);
  });
});

describe('hi-lo equations and the pot', () => {
  /** Three seats at the equation stage with a pot of 6 and these hands. */
  function table(): HiLoState {
    const state = checkToEquations(started(3));
    state.pot = 6;
    return state;
  }

  it('lets a seat see its own marker and equation but never another seat before the reveal', () => {
    const state = table();
    deal(state, 0, [num(10), num(10, 'silver'), num(1), num(0)]);
    deal(state, 1, [num(10, 'bronze'), num(9), num(1, 'silver'), num(0, 'silver')]);
    const current = play(
      state,
      0,
      'high',
      num(10),
      op(0, 'plus'),
      num(10, 'silver'),
      op(0, 'divide'),
      num(1),
      op(0, 'minus'),
      num(0),
    );
    expect(current.phase).toBe('equation');
    for (const viewer of [1, 2, 'spectator'] as const) {
      const seen = engine.view(current, viewer);
      const seats = (
        seen.table as { seats: { hidden: unknown; marker: unknown; submitted: boolean }[] }
      ).seats;
      expect(seats[0]?.hidden).toBeNull();
      expect(seats[0]?.marker).toBeNull();
      // only the fact that it has submitted is public
      expect(seats[0]?.submitted).toBe(true);
      expect(JSON.stringify(seen)).not.toContain('10 + 10');
      expect(JSON.stringify(seen)).not.toContain('"t10gold"');
    }
    const own = engine.view(current, 0).table as {
      me: { marker: string; equations: { text: string }[] };
    };
    expect(own.me.marker).toBe('high');
    expect(own.me.equations[0]?.text).toBe('10 + 10 ÷ 1 − 0');
  });

  it('gives the closest 하이 and 로우 half the pot each and every equation becomes public at the reveal', () => {
    let state = table();
    // seat 0: 10 + 10 ÷ 1 − 0 = 20 on 하이; seat 1: 3 − 2 + 0 ÷ 1 = 1 on 로우; seat 2: 10 + 9 ÷ 1 − 0 = 19 on 하이
    deal(state, 0, [num(10), num(10, 'silver'), num(1), num(0)]);
    deal(state, 1, [num(3), num(2), num(1, 'silver'), num(0, 'silver')]);
    deal(state, 2, [num(10, 'bronze'), num(9), num(1, 'bronze'), num(0, 'bronze')]);
    state = play(
      state,
      0,
      'high',
      num(10),
      op(0, 'plus'),
      num(10, 'silver'),
      op(0, 'divide'),
      num(1),
      op(0, 'minus'),
      num(0),
    );
    state = play(
      state,
      1,
      'low',
      num(3),
      op(1, 'minus'),
      num(2),
      op(1, 'plus'),
      num(0, 'silver'),
      op(1, 'divide'),
      num(1, 'silver'),
    );
    expect(state.phase).toBe('equation');
    const before = state.seats.map((seat) => seat.chips);
    state = play(
      state,
      2,
      'high',
      num(10, 'bronze'),
      op(2, 'plus'),
      num(9),
      op(2, 'divide'),
      num(1, 'bronze'),
      op(2, 'minus'),
      num(0, 'bronze'),
    );
    expect(state.phase).toBe('reveal');
    expect(state.seats.map((seat, index) => seat.chips - (before[index] ?? 0))).toEqual([3, 3, 0]);
    expect(state.last?.high).toEqual(['p0']);
    expect(state.last?.low).toEqual(['p1']);
    const view = engine.view(state, 2).table as {
      last: { seats: { marker: string; equations: { text: string }[]; hidden: unknown }[] };
    };
    expect(view.last.seats.map((seat) => seat.marker)).toEqual(['high', 'low', 'high']);
    expect(view.last.seats[0]?.equations[0]?.text).toBe('10 + 10 ÷ 1 − 0');
    expect(view.last.seats.every((seat) => seat.hidden !== null)).toBe(true);
    // a viewer who is not the owner now sees the hidden cards
    expect(
      (engine.view(state, 'spectator').table as { seats: { hidden: unknown }[] }).seats[1]?.hidden,
    ).not.toBeNull();
  });

  it('gives the whole pot to the winner when every seat chose one side, and discards an odd chip of a half split', () => {
    let state = table();
    deal(state, 0, [num(10), num(10, 'silver'), num(1), num(0)]);
    deal(state, 1, [num(10, 'bronze'), num(9), num(1, 'silver'), num(0, 'silver')]);
    deal(state, 2, [num(5), num(5, 'silver'), num(1, 'bronze'), num(0, 'bronze')]);
    state.pot = 7;
    state = play(
      state,
      0,
      'high',
      num(10),
      op(0, 'plus'),
      num(10, 'silver'),
      op(0, 'divide'),
      num(1),
      op(0, 'minus'),
      num(0),
    );
    state = play(
      state,
      1,
      'high',
      num(10, 'bronze'),
      op(1, 'plus'),
      num(9),
      op(1, 'divide'),
      num(1, 'silver'),
      op(1, 'minus'),
      num(0, 'silver'),
    );
    const before = state.seats.map((seat) => seat.chips);
    state = play(
      state,
      2,
      'high',
      num(5),
      op(2, 'plus'),
      num(5, 'silver'),
      op(2, 'divide'),
      num(1, 'bronze'),
      op(2, 'minus'),
      num(0, 'bronze'),
    );
    expect(state.seats.map((seat, index) => seat.chips - (before[index] ?? 0))).toEqual([7, 0, 0]);

    // 하이 and 로우 with an odd pot of 5: 2 and 2, one chip discarded
    let split = table();
    deal(split, 0, [num(10), num(10, 'silver'), num(1), num(0)]);
    deal(split, 1, [num(3), num(2), num(1, 'silver'), num(0, 'silver')]);
    deal(split, 2, [num(5), num(5, 'silver'), num(1, 'bronze'), num(0, 'bronze')]);
    split.pot = 5;
    split = play(
      split,
      0,
      'high',
      num(10),
      op(0, 'plus'),
      num(10, 'silver'),
      op(0, 'divide'),
      num(1),
      op(0, 'minus'),
      num(0),
    );
    split = play(
      split,
      1,
      'low',
      num(3),
      op(1, 'minus'),
      num(2),
      op(1, 'plus'),
      num(0, 'silver'),
      op(1, 'divide'),
      num(1, 'silver'),
    );
    const base = split.seats.map((seat) => seat.chips);
    split = play(
      split,
      2,
      'high',
      num(5),
      op(2, 'plus'),
      num(5, 'silver'),
      op(2, 'divide'),
      num(1, 'bronze'),
      op(2, 'minus'),
      num(0, 'bronze'),
    );
    expect(split.seats.map((seat, index) => seat.chips - (base[index] ?? 0))).toEqual([2, 2, 0]);
  });

  it('breaks an equal distance on 하이 by the largest number card and then by tier', () => {
    // both reach 20 with a 10: seat 1 holds the higher tier (gold over silver)
    let state = table();
    deal(state, 0, [num(10, 'silver'), num(10, 'black'), num(1), num(0)]);
    deal(state, 1, [num(10, 'gold'), num(10, 'bronze'), num(1, 'silver'), num(0, 'silver')]);
    deal(state, 2, [num(2), num(2, 'silver'), num(1, 'bronze'), num(0, 'bronze')]);
    state = play(
      state,
      0,
      'high',
      num(10, 'silver'),
      op(0, 'plus'),
      num(10, 'black'),
      op(0, 'divide'),
      num(1),
      op(0, 'minus'),
      num(0),
    );
    state = play(
      state,
      1,
      'high',
      num(10, 'gold'),
      op(1, 'plus'),
      num(10, 'bronze'),
      op(1, 'divide'),
      num(1, 'silver'),
      op(1, 'minus'),
      num(0, 'silver'),
    );
    state = play(
      state,
      2,
      'low',
      num(2),
      op(2, 'minus'),
      num(2, 'silver'),
      op(2, 'plus'),
      num(0, 'bronze'),
      op(2, 'divide'),
      num(1, 'bronze'),
    );
    expect(state.phase).toBe('reveal');
    expect(state.last?.high).toEqual(['p1']);

    // both reach 18: the seat whose largest card is a 10 beats the one whose largest is a 9
    let card = table();
    deal(card, 0, [num(9), num(9, 'silver'), num(1, 'gold'), num(0, 'gold')]);
    deal(card, 1, [num(10, 'black'), num(8, 'black'), num(1, 'black'), num(0, 'black')]);
    deal(card, 2, [num(2), num(2, 'silver'), num(1, 'bronze'), num(0, 'bronze')]);
    card = play(
      card,
      0,
      'high',
      num(9),
      op(0, 'plus'),
      num(9, 'silver'),
      op(0, 'divide'),
      num(1, 'gold'),
      op(0, 'minus'),
      num(0, 'gold'),
    );
    card = play(
      card,
      1,
      'high',
      num(10, 'black'),
      op(1, 'plus'),
      num(8, 'black'),
      op(1, 'divide'),
      num(1, 'black'),
      op(1, 'minus'),
      num(0, 'black'),
    );
    card = play(
      card,
      2,
      'low',
      num(2),
      op(2, 'minus'),
      num(2, 'silver'),
      op(2, 'plus'),
      num(0, 'bronze'),
      op(2, 'divide'),
      num(1, 'bronze'),
    );
    expect(card.last?.high).toEqual(['p1']);
  });

  it('breaks an equal distance on 로우 by the smallest number card and then by the lower tier', () => {
    // both reach 1: seat 0 holds a 0, seat 1 a 2 as its smallest
    let state = table();
    deal(state, 0, [num(3), num(2), num(1, 'silver'), num(0, 'silver')]);
    deal(state, 1, [num(2, 'bronze'), num(2, 'silver'), num(3, 'bronze'), num(3, 'silver')]);
    deal(state, 2, [num(5), num(5, 'silver'), num(1, 'black'), num(0, 'black')]);
    state = play(
      state,
      0,
      'low',
      num(3),
      op(0, 'minus'),
      num(2),
      op(0, 'plus'),
      num(0, 'silver'),
      op(0, 'divide'),
      num(1, 'silver'),
    );
    state = play(
      state,
      1,
      'low',
      num(2, 'bronze'),
      op(1, 'divide'),
      num(2, 'silver'),
      op(1, 'plus'),
      num(3, 'bronze'),
      op(1, 'minus'),
      num(3, 'silver'),
    );
    state = play(
      state,
      2,
      'high',
      num(5),
      op(2, 'plus'),
      num(5, 'silver'),
      op(2, 'divide'),
      num(1, 'black'),
      op(2, 'minus'),
      num(0, 'black'),
    );
    expect(state.last?.low).toEqual(['p0']);

    // the same smallest card, a 0 each: the lower tier wins on 로우 (silver over gold)
    let tier = table();
    deal(tier, 0, [num(3), num(2), num(1, 'silver'), num(0, 'silver')]);
    deal(tier, 1, [num(3, 'silver'), num(2, 'silver'), num(1, 'bronze'), num(0, 'gold')]);
    deal(tier, 2, [num(5), num(5, 'silver'), num(1, 'black'), num(0, 'black')]);
    tier = play(
      tier,
      0,
      'low',
      num(3),
      op(0, 'minus'),
      num(2),
      op(0, 'plus'),
      num(0, 'silver'),
      op(0, 'divide'),
      num(1, 'silver'),
    );
    tier = play(
      tier,
      1,
      'low',
      num(3, 'silver'),
      op(1, 'minus'),
      num(2, 'silver'),
      op(1, 'plus'),
      num(0, 'gold'),
      op(1, 'divide'),
      num(1, 'bronze'),
    );
    tier = play(
      tier,
      2,
      'high',
      num(5),
      op(2, 'plus'),
      num(5, 'silver'),
      op(2, 'divide'),
      num(1, 'black'),
      op(2, 'minus'),
      num(0, 'black'),
    );
    expect(tier.last?.low).toEqual(['p0']);
  });
});

describe('hi-lo swing', () => {
  function swingTable(): HiLoState {
    const state = checkToEquations(started(3));
    state.pot = 6;
    // seat 0 swings with a 20 and a 1; seat 1 reaches 1 too and wins 로우 by its smaller card; seat 2 is 하이 at 19
    deal(state, 0, [num(10), num(10, 'silver'), num(1), num(0, 'black')]);
    deal(state, 1, [num(3), num(2), num(1, 'silver'), num(0, 'gold')]);
    deal(state, 2, [num(10, 'bronze'), num(9), num(1, 'bronze'), num(0, 'bronze')]);
    return state;
  }
  const swingMove = (): HiLoAction => ({
    type: 'submit',
    marker: 'swing',
    high: ids(
      num(10),
      op(0, 'plus'),
      num(10, 'silver'),
      op(0, 'divide'),
      num(1),
      op(0, 'minus'),
      num(0, 'black'),
    ),
    low: ids(
      num(10),
      op(0, 'minus'),
      num(10, 'silver'),
      op(0, 'plus'),
      num(0, 'black'),
      op(0, 'divide'),
      num(1),
    ),
  });

  it('takes the whole pot when the 스윙 is closest on both sides', () => {
    let state = swingTable();
    state = accept(state, 0, swingMove(), 2000);
    state = play(
      state,
      1,
      'high',
      num(3),
      op(1, 'plus'),
      num(2),
      op(1, 'divide'),
      num(1, 'silver'),
      op(1, 'minus'),
      num(0, 'gold'),
    );
    const before = state.seats.map((seat) => seat.chips);
    state = play(
      state,
      2,
      'high',
      num(10, 'bronze'),
      op(2, 'plus'),
      num(9),
      op(2, 'divide'),
      num(1, 'bronze'),
      op(2, 'minus'),
      num(0, 'bronze'),
    );
    expect(state.seats.map((seat, index) => seat.chips - (before[index] ?? 0))).toEqual([6, 0, 0]);
    expect(state.last?.whole).toBe('p0');
  });

  it('loses both sides when the 스윙 loses one, and judges the sides among the other seats', () => {
    let state = swingTable();
    state = accept(state, 0, swingMove(), 2000);
    // seat 1 reaches 로우 exactly with a smaller card, so the swing loses 로우 and with it 하이
    state = play(
      state,
      1,
      'low',
      num(3),
      op(1, 'minus'),
      num(2),
      op(1, 'plus'),
      num(0, 'gold'),
      op(1, 'divide'),
      num(1, 'silver'),
    );
    const before = state.seats.map((seat) => seat.chips);
    state = play(
      state,
      2,
      'high',
      num(10, 'bronze'),
      op(2, 'plus'),
      num(9),
      op(2, 'divide'),
      num(1, 'bronze'),
      op(2, 'minus'),
      num(0, 'bronze'),
    );
    // the swing's 20 would have beaten seat 2's 19 on 하이, but it lost both: 하이 goes to seat 2, 로우 to seat 1
    expect(state.seats.map((seat, index) => seat.chips - (before[index] ?? 0))).toEqual([0, 3, 3]);
    expect(state.last?.whole).toBeNull();
  });

  /** Advances past the reveal pause into whatever follows it. */
  const nextRound = (state: HiLoState): HiLoState => engine.advance(state, state.dueAt ?? 0).state;

  it('carries the pot into the next round when every seat missed its equation time (GAMES-26 r46)', () => {
    let state = checkToEquations(started(2), 1000);
    state.pot = 6;
    const before = state.seats.map((seat) => seat.chips);
    state = engine.advance(state, 1000 + HI_LO.equationMs).state;
    expect(state.phase).toBe('reveal');
    // nobody gets chips back: missing the time loses the round
    expect(state.seats.map((seat, index) => seat.chips - (before[index] ?? 0))).toEqual([0, 0]);
    expect(state.last).toMatchObject({ pot: 6, carried: 6, whole: null, high: [], low: [] });
    // a round follows, so the pot is called carried
    expect(state.last).toMatchObject({ final: false, heir: null });
    expect(state.log.at(-1)).toContain('판돈 6칩 이월');
    expect(state.last?.seats.map((seat) => seat.award)).toEqual([0, 0]);
    const next = nextRound(state);
    expect(next.round).toBe(2);
    expect(next.pot).toBe(6 + 2 * HI_LO.ante);
  });

  it('carries the pot when every 스윙 fails, and a pot left at the match end goes to no one (GAMES-26 r46)', () => {
    let state = checkToEquations(started(2), 1000);
    state.pot = 6;
    // seat 0 is closest on 하이 and seat 1 on 로우: neither swing wins both sides, so both lose both
    deal(state, 0, [num(10), num(10, 'silver'), num(1), num(0, 'black')]);
    deal(state, 1, [num(3), num(2), num(1, 'silver'), num(0, 'gold')]);
    const before = state.seats.map((seat) => seat.chips);
    state = accept(state, 0, swingMove(), 2000);
    state = accept(
      state,
      1,
      {
        type: 'submit',
        marker: 'swing',
        high: ids(
          num(3),
          op(1, 'plus'),
          num(2),
          op(1, 'divide'),
          num(1, 'silver'),
          op(1, 'minus'),
          num(0, 'gold'),
        ),
        low: ids(
          num(3),
          op(1, 'minus'),
          num(2),
          op(1, 'plus'),
          num(0, 'gold'),
          op(1, 'divide'),
          num(1, 'silver'),
        ),
      },
      2000,
    );
    expect(state.phase).toBe('reveal');
    expect(state.seats.map((seat, index) => seat.chips - (before[index] ?? 0))).toEqual([0, 0]);
    expect(state.last).toMatchObject({ carried: 6, whole: null, high: [], low: [] });
    const next = nextRound(state);
    expect(next.round).toBe(2);
    expect(next.pot).toBe(6 + 2 * HI_LO.ante);
    // the same carry on the last round: the match ends and no seat takes the pot
    const last = structuredClone(state);
    last.round = HI_LO.rounds;
    const finished = nextRound(last);
    expect(finished.phase).toBe('finished');
    expect(finished.pot).toBe(0);
    expect(finished.seats.map((seat) => seat.chips)).toEqual(state.seats.map((seat) => seat.chips));
  });

  it('gives a carried pot to the one seat left with chips and ends the match there (GAMES-26 r47)', () => {
    // three seats: one folds to a 1-chip raise, the other two stake their last 18 chips and miss the equation time
    let state = started(3);
    const raiser = state.actor ?? -1;
    state = accept(state, raiser, { type: 'raise', to: 1 }, 100);
    const folder = state.actor ?? -1;
    state = accept(state, folder, { type: 'fold' }, 100);
    const caller = state.actor ?? -1;
    state = clearDiscards(accept(state, caller, { type: 'call' }, 100), 100);
    expect(state).toMatchObject({ phase: 'bet', betting: 2, cap: HI_LO.startChips - 2 });
    state = accept(state, state.actor ?? -1, { type: 'raise', to: HI_LO.startChips - 2 }, 200);
    state = accept(state, state.actor ?? -1, { type: 'call' }, 200);
    expect(state).toMatchObject({ phase: 'equation', pot: 41 });
    state = engine.advance(state, 200 + HI_LO.equationMs).state;
    expect(state.last).toMatchObject({ round: 1, pot: 41, carried: 41, whole: null });
    // no round follows: the pot is not called carried, and the reveal names the seat that takes it
    expect(state.last).toMatchObject({ final: true, heir: seatAt(state, folder).id });
    expect(state.log.at(-1)).not.toContain('이월');
    expect(state.seats.map((seat) => seat.chips)).toEqual(
      [0, 1, 2].map((index) => (index === folder ? 19 : 0)),
    );
    const finished = nextRound(state);
    expect(finished).toMatchObject({ phase: 'finished', round: 1, pot: 0 });
    // the folded seat takes the pot no further round could deal, so it holds every chip
    expect(seatAt(finished, folder).chips).toBe(3 * HI_LO.startChips);
    expect(finished.ranked[0]).toBe(seatAt(finished, folder).id);
    expect([raiser, caller].map((index) => seatAt(finished, index).rank)).toEqual([2, 2]);
    expect(finished.log.at(-1)).toContain('남은 판돈 41칩을 가져감');
  });

  it('does not call a pot carried after the last round, and states both rules in its help (GAMES-26 r47)', () => {
    const last = checkToEquations(started(2), 1000);
    last.pot = 6;
    last.round = HI_LO.rounds;
    const state = engine.advance(last, 1000 + HI_LO.equationMs).state;
    expect(state.last).toMatchObject({ carried: 6, final: true, heir: null });
    expect(state.log.at(-1)).not.toContain('이월');
    const finished = nextRound(state);
    expect(finished.phase).toBe('finished');
    expect(finished.log.join(' ')).not.toContain('이월');
    expect(finished.log.at(-1)).toContain('아무에게도 가지 않음');
    const help = (engine.view(started(2), 0) as { help: string }).help;
    expect(help).toContain('루트는 적용할 숫자 바로 앞에 놓으세요.');
    expect(help).toContain('이긴 자리가 없으면 판돈은 다음 라운드로 넘어가요.');
  });

  it('ends the match with the carried pot going to no one when no seat has chips left (GAMES-26 r47)', () => {
    // two seats stake every chip in the first betting round and both miss the equation time
    let state = started(2);
    state = accept(state, state.actor ?? -1, { type: 'raise', to: HI_LO.startChips - 1 }, 100);
    state = clearDiscards(accept(state, state.actor ?? -1, { type: 'call' }, 100), 100);
    expect(state).toMatchObject({ phase: 'equation', pot: 2 * HI_LO.startChips });
    state = engine.advance(state, 100 + HI_LO.equationMs).state;
    expect(state.last).toMatchObject({ carried: 2 * HI_LO.startChips, whole: null });
    expect(state.last).toMatchObject({ final: true, heir: null });
    expect(state.log.at(-1)).not.toContain('이월');
    const finished = nextRound(state);
    expect(finished).toMatchObject({ phase: 'finished', round: 1, pot: 0 });
    expect(finished.seats.map((seat) => [seat.chips, seat.out, seat.rank])).toEqual([
      [0, 1, 1],
      [0, 1, 1],
    ]);
    expect(finished.log.at(-1)).toContain('아무에게도 가지 않음');
  });
});

describe('hi-lo equation checks', () => {
  it('refuses an equation that leaves a card out, repeats one, uses another seat card or is not an equation', () => {
    const state = checkToEquations(started(2));
    deal(state, 0, [num(10), num(10, 'silver'), num(1), num(0)]);
    const full = ids(
      num(10),
      op(0, 'plus'),
      num(10, 'silver'),
      op(0, 'divide'),
      num(1),
      op(0, 'minus'),
      num(0),
    );
    expect(
      refusal(state, 0, { type: 'submit', marker: 'high', cards: full.slice(0, 5) }, 2000),
    ).toContain('모두');
    expect(
      refusal(
        state,
        0,
        { type: 'submit', marker: 'high', cards: [...full.slice(0, 6), full[0]] },
        2000,
      ),
    ).toContain('모두');
    expect(
      refusal(
        state,
        0,
        { type: 'submit', marker: 'high', cards: [...full.slice(0, 6), 'zzz'] },
        2000,
      ),
    ).toContain('내 카드');
    // two numbers side by side
    const swapped = [full[0], full[2], full[1], full[3], full[4], full[5], full[6]];
    expect(refusal(state, 0, { type: 'submit', marker: 'high', cards: swapped }, 2000)).toContain(
      '계산할 수 없는',
    );
    // division by zero
    const zero = ids(
      num(10),
      op(0, 'plus'),
      num(10, 'silver'),
      op(0, 'minus'),
      num(1),
      op(0, 'divide'),
      num(0),
    );
    expect(refusal(state, 0, { type: 'submit', marker: 'high', cards: zero }, 2000)).toContain(
      '계산할 수 없는',
    );
    expect(refusal(state, 0, { type: 'submit', marker: 'middle', cards: full }, 2000)).toBeTruthy();
  });

  it('accepts a root placed before the number it covers', () => {
    const state = checkToEquations(started(2));
    deal(state, 0, [num(9), num(10, 'silver'), num(1), num(0)], [root(1)]);
    const withRoot = ids(
      root(1),
      num(9),
      op(0, 'plus'),
      num(10, 'silver'),
      op(0, 'divide'),
      num(1),
      op(0, 'minus'),
      num(0),
    );
    const next = accept(state, 0, { type: 'submit', marker: 'high', cards: withRoot }, 2000);
    expect(next.seats[0]?.equations[0]?.value).toBe(13);
    // the same hand with the root left out is not a full use of the cards
    expect(
      refusal(state, 0, { type: 'submit', marker: 'high', cards: withRoot.slice(1) }, 2000),
    ).toContain('모두');
  });

  it('loses the round for a seat with no equation when 90 seconds run out', () => {
    let state = checkToEquations(started(2), 1000);
    expect(engine.advance(state, 1000).deadline).toBe(1000 + HI_LO.equationMs);
    deal(state, 0, [num(10), num(10, 'silver'), num(1), num(0)]);
    state = play(
      state,
      0,
      'high',
      num(10),
      op(0, 'plus'),
      num(10, 'silver'),
      op(0, 'divide'),
      num(1),
      op(0, 'minus'),
      num(0),
    );
    const before = seatAt(state, 0).chips;
    state = engine.advance(state, 1000 + HI_LO.equationMs).state;
    expect(state.phase).toBe('reveal');
    expect(seatAt(state, 0).chips).toBe(before + (state.last?.pot ?? -1));
    expect(state.last?.seats.find((seat) => seat.id === 'p1')?.outcome).toBe('timeout');
  });
});

describe('hi-lo match', () => {
  it('starts every seat at 20 chips and ends after 10 rounds, ranked by chips', () => {
    expect(HI_LO.startChips).toBe(20);
    expect(HI_LO.rounds).toBe(10);
    const first = engine.create({}, 11, seatsOf(3, 'normal'), 0);
    const state = runOut(first.state, first.deadline);
    expect(state.phase).toBe('finished');
    expect(state.round).toBeLessThanOrEqual(10);
    const result = engine.result(state);
    expect(result?.scores).toHaveLength(3);
    const chips = state.ranked.map((id) => state.seats.find((seat) => seat.id === id)?.chips ?? -1);
    expect([...chips].sort((a, b) => b - a)).toEqual(chips);
  });

  it('ends when one seat holds every chip and puts a seat at 0 out of the next rounds', () => {
    const first = engine.create({}, 5, seatsOf(2, 'normal'), 0);
    const state = first.state;
    seatAt(state, 1).chips = 1;
    // the seat's last chip goes in as the ante of the next round; it holds none after losing the round
    let current = engine.create({}, 5, seatsOf(2, 'normal'), 0).state;
    seatAt(current, 0).chips = 30;
    seatAt(current, 1).chips = 0;
    seatAt(current, 1).out = 1;
    current.phase = 'reveal';
    current.dueAt = 100;
    current = engine.advance(current, 100).state;
    expect(current.phase).toBe('finished');
    expect(current.ranked[0]).toBe('p0');
  });

  it('ranks seats out at 0 chips below every seat with chips, a later exit above an earlier one (GAMES-26 r46)', () => {
    let state = engine.create({}, 5, seatsOf(5, 'normal'), 0).state;
    const chips = [30, 5, 0, 0, 0];
    const out = [undefined, undefined, 3, 5, 3];
    state.seats.forEach((seat, index) => {
      seat.chips = chips[index] ?? 0;
      seat.out = out[index];
    });
    state.round = HI_LO.rounds;
    state.phase = 'reveal';
    state.dueAt = 100;
    state = engine.advance(state, 100).state;
    expect(state.phase).toBe('finished');
    expect(state.ranked).toEqual(['p0', 'p1', 'p3', 'p2', 'p4']);
    // seats out in the same round share the rank
    expect(state.seats.map((seat) => seat.rank)).toEqual([1, 2, 4, 3, 4]);
  });

  it('is deterministic and the same whether a call is late or stepped', () => {
    const first = engine.create({}, 21, seatsOf(4, 'hard'), 0);
    const stepped = runOut(first.state, first.deadline);
    const late = engine.advance(first.state, 10_000_000).state;
    expect(JSON.stringify(late)).toBe(JSON.stringify(stepped));
    const again = runOut(first.state, first.deadline);
    expect(JSON.stringify(again)).toBe(JSON.stringify(stepped));
  });

  it('folds a seat that leaves and plays on without it', () => {
    let state = started(3);
    const actor = state.actor ?? 0;
    state = engine.leave(state, actor, 100).state;
    expect(seatAt(state, actor).left).toBe(true);
    expect(seatAt(state, actor).folded).toBe(true);
    expect(state.actor).not.toBe(actor);
    state = engine.leave(state, state.actor ?? 0, 100).state;
    expect(state.phase).toBe('reveal');
  });
});

describe('hi-lo views', () => {
  it('never shows another seat a hidden card or the spectator any hidden card before the reveal', () => {
    let state = started(3);
    for (const viewer of [0, 1, 2, 'spectator'] as const) {
      const table = engine.view(state, viewer).table as { seats: { hidden: unknown }[] };
      table.seats.forEach((seat, index) => {
        if (viewer === index) expect(seat.hidden).not.toBeNull();
        else expect(seat.hidden).toBeNull();
      });
    }
    const hiddenIds = state.seats.map((seat) => seat.hidden?.id ?? '');
    const spectator = JSON.stringify(engine.view(state, 'spectator'));
    for (const id of hiddenIds) expect(spectator).not.toContain(`"${id}"`);
    state = checkToEquations(state);
    const hand = seatAt(state, 0).hidden?.id ?? '';
    expect(JSON.stringify(engine.view(state, 1))).not.toContain(`"id":"${hand}"`);
  });
});

describe('hi-lo bots', () => {
  it('finish all-bot tables of 2 and 6 seats at every level', () => {
    for (const level of BOT_LEVEL_IDS) {
      for (const count of [2, 6]) {
        const first = engine.create({}, 100 + count, seatsOf(count, level), 0);
        const state = runOut(first.state, first.deadline);
        expect(state.phase, `${level} ${String(count)}`).toBe('finished');
        expect(engine.result(state)?.scores).toHaveLength(count);
        expect(state.seats.reduce((sum, seat) => sum + seat.chips, 0)).toBeLessThanOrEqual(
          count * HI_LO.startChips,
        );
      }
    }
  });

  it('raises at most once a betting round, small in the first, with three computers who like their cards (GAMES-26 r48)', () => {
    const first = engine.create({}, 11, seatsOf(3, 'expert'), 0);
    let state = first.state;
    let next = first.deadline;
    // run the deal to the first betting step of round 1
    while (
      next !== null &&
      !(state.phase === 'bet' && state.betting === 1 && state.pending.length)
    ) {
      const moved = engine.advance(state, next);
      state = moved.state;
      next = moved.deadline;
    }
    // every seat holds 10, 7 and 3: 10 + 7 + 3 reaches 20 exactly, a hand a computer wants to raise on
    for (const seat of state.seats) {
      seat.hidden = num(10, 'gold');
      seat.open = [num(7, 'silver'), num(3, 'bronze')];
    }
    const ceiling = Math.floor(state.cap * HI_LO_LEVELS.expert.openShare);
    const raises = new Map<number, number>();
    let highest = 0;
    while (next !== null && state.phase === 'bet' && state.betting === 1) {
      const actor = state.actor ?? -1;
      const before = state.bet;
      const moved = engine.advance(state, next);
      state = moved.state;
      next = moved.deadline;
      if (state.bet > before) raises.set(actor, (raises.get(actor) ?? 0) + 1);
      highest = Math.max(highest, state.bet);
    }
    expect([...raises.values()].every((count) => count === 1)).toBe(true);
    expect(raises.size).toBeGreaterThanOrEqual(2);
    expect(highest).toBeGreaterThan(0);
    expect(highest).toBeLessThanOrEqual(ceiling);
    expect(highest).toBeLessThan(state.cap);
    // the round goes on to its second betting round
    while (next !== null && !(state.phase === 'bet' && state.betting === 2)) {
      const moved = engine.advance(state, next);
      state = moved.state;
      next = moved.deadline;
    }
    expect(state.betting).toBe(2);
    expect(state.round).toBe(1);
  });

  it('lets expert end with more chips than beginner in at least 7 of 10 seeded two-seat matches', () => {
    let wins = 0;
    for (let seed = 1; seed <= 10; seed += 1) {
      const expertSeat = seed % 2;
      const seats: SeatInfo[] = [0, 1].map((index) => ({
        name: `자리${String(index + 1)}`,
        bot: true,
        botDifficulty: index === expertSeat ? 'expert' : 'beginner',
      }));
      const first = engine.create({}, seed * 7919, seats, 0);
      const state = runOut(first.state, first.deadline);
      if (seatAt(state, expertSeat).chips > seatAt(state, 1 - expertSeat).chips) wins += 1;
    }
    expect(wins).toBeGreaterThanOrEqual(7);
  });
});

describe('hi-lo catalogue entry', () => {
  it('lists hi-lo in the legend bundle with its origin and no steps', async () => {
    const game = GAME_BY_ID.get('hi-lo');
    expect(game).toMatchObject({
      bundle: 'legend',
      season: 1,
      name: '하나와 스물',
      seats: 6,
      minSeats: 2,
      cover: '/assets/covers/hi-lo.webp',
    });
    // the match ran over episodes 10 and 11 (GAMES-23, T329)
    expect(game && gameOrigin(game)).toBe('시즌 1 · 10~11화 · 6일차 메인 매치');
    expect(game?.inducted).toBeTruthy();
    expect(BROADCAST_ROUNDS['hi-lo']).toBe(10);
    expect(GAME_LEVELS['hi-lo']).toEqual({ none: true });
    expect((await loadEngine('hi-lo')).id).toBe('hi-lo');
  });
});
