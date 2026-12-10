import { describe, expect, it } from 'vitest';
import { BOT_LEVEL_IDS, type BotLevel } from '../../src/bots.ts';
import { BROADCAST_ROUNDS, GAME_BY_ID, gameOrigin } from '../../src/catalog.ts';
import engine, {
  bidOf,
  HOLD_BID,
  HOLD_LEVELS,
  ownBudget,
  sightOf,
  type HoldAction,
  type HoldSeat,
  type HoldState,
} from '../../src/games/hold-bid.ts';
import { GAME_LEVELS } from '../../src/levels.ts';
import { loadEngine } from '../../src/registry.ts';
import { createRng } from '../../src/rng.ts';
import { isRejection, type SeatInfo } from '../../src/types.ts';

import { expectGolden } from '../golden.ts';
import { asRecorded, goldenRecords, recordName } from './replay.ts';

describe('hold-bid golden records', () => {
  it.each(goldenRecords('hold-bid').map((record) => [recordName(record), record] as const))(
    'reproduces %s',
    (_name, record) => {
      expectGolden(asRecorded(engine), record);
    },
  );
});

const { gatherMs, countMs, budgetMs, tenthMs, resultMs, auctions } = HOLD_BID;
/** Where the count begins and ends in the first auction, which opens at time 0. */
const COUNT_AT = gatherMs;
const BID_AT = gatherMs + countMs;

const seatsOf = (count: number, level?: BotLevel): SeatInfo[] =>
  Array.from({ length: count }, (_, index) => ({
    name: `자리${String(index + 1)}`,
    bot: level !== undefined,
    ...(level && { botDifficulty: level }),
  }));

const start = (count: number, seed = 1) => engine.create({}, seed, seatsOf(count), 0).state;

const accept = (state: HoldState, seat: number, action: HoldAction, now: number): HoldState => {
  const result = engine.act(state, seat, action, now);
  if (isRejection(result)) throw new Error(result.reason);
  return result.state;
};

const refusal = (state: HoldState, seat: number, action: unknown, now: number): string => {
  const result = engine.act(state, seat, action, now);
  if (!isRejection(result)) throw new Error('expected a refusal');
  return result.reason;
};

const seatAt = (state: HoldState, index: number): HoldSeat => {
  const seat = state.seats[index];
  if (!seat) throw new Error(`no seat ${String(index)}`);
  return seat;
};

const hold = (state: HoldState, seat: number, now = 100) =>
  accept(state, seat, { type: 'hold' }, now);
const release = (state: HoldState, seat: number, now: number) =>
  accept(state, seat, { type: 'release' }, now);
const advance = (state: HoldState, now: number) => engine.advance(state, now).state;

/** Seats `holders` press at once, the others never do; one hand-built first auction. */
function pressed(count: number, holders: number[]): HoldState {
  return holders.reduce((state, seat) => hold(state, seat), start(count));
}

describe('hold-bid rules', () => {
  it('opens the first auction for every seat with a 10-minute budget and 19 auctions', () => {
    const step = engine.create({}, 7, seatsOf(3), 1000);
    expect(HOLD_BID.budgetMs).toBe(600_000);
    expect(HOLD_BID.auctions).toBe(19);
    expect(step.state.seats.map((seat) => seat.budgetMs)).toEqual([budgetMs, budgetMs, budgetMs]);
    expect(step.state.auction).toMatchObject({
      index: 1,
      openedAt: 1000,
      startedAt: 1000 + gatherMs,
      countEndsAt: 1000 + gatherMs + countMs,
      stage: 'gather',
    });
    expect(step.deadline).toBe(1000 + gatherMs);
    expect(() => engine.create({}, 1, seatsOf(1), 0)).toThrow(RangeError);
    expect(() => engine.create({}, 1, seatsOf(7), 0)).toThrow(RangeError);
  });

  it('counts a seat that is not holding when the count starts as a pass: the sole hand is not decided at 0.0 s but spends until it lets go', () => {
    let state = pressed(3, [0]);
    state = advance(state, COUNT_AT);
    expect(state.auction.stage).toBe('count');
    state = advance(state, BID_AT);
    // the auction runs on with one hand
    expect(state.phase).toBe('auction');
    expect(state.auction.stage).toBe('bid');
    expect(state.history).toEqual([]);
    state = advance(state, BID_AT + 20_000);
    expect(state.phase).toBe('auction');
    state = release(state, 0, BID_AT + 20_050);
    state = advance(state, BID_AT + 20_100);
    expect(state.phase).toBe('result');
    expect(state.history).toEqual([{ auction: 1, winner: 'p0', tenths: 200 }]);
    expect(seatAt(state, 0)).toMatchObject({ markers: 1, budgetMs: budgetMs - 20_000 });
    expect(state.seats.slice(1).map((seat) => seat.budgetMs)).toEqual([budgetMs, budgetMs]);
  });

  it('spends nothing for a release inside the 5-second count', () => {
    let state = pressed(2, [0, 1]);
    state = advance(state, COUNT_AT);
    state = release(state, 1, COUNT_AT + 2500);
    expect(state.auction.releases).toEqual([]);
    state = advance(state, BID_AT);
    // seat 0 is the sole hand now and spends until it lets go; seat 1 passed for nothing
    expect(state.phase).toBe('auction');
    state = release(state, 0, BID_AT + 1_000);
    state = advance(state, BID_AT + 1_100);
    expect(state.history[0]).toMatchObject({ winner: 'p0', tenths: 10 });
    expect(state.seats.map((seat) => seat.budgetMs)).toEqual([budgetMs - 1_000, budgetMs]);
  });

  it('keeps the auction running and both budgets draining until the last hand lets go, which pays its own hold', () => {
    let state = pressed(2, [0, 1]);
    state = advance(state, BID_AT);
    expect(state.auction.stage).toBe('bid');
    // seat 0 lets go 1.0 s into the bid: nothing is decided and the clock goes on
    state = release(state, 0, BID_AT + 1_000);
    expect(state.phase).toBe('auction');
    expect(state.history).toEqual([]);
    const middle = advance(state, BID_AT + 2_000);
    expect(middle.phase).toBe('auction');
    expect(middle.history).toEqual([]);
    expect(middle.log).toEqual([]);
    expect(seatAt(middle, 1).holding).toBe(true);
    // seat 1 lets go 3.4 s into the bid: tenth 34; the auction is decided when that tenth is over
    state = release(middle, 1, BID_AT + 3_400);
    expect(state.phase).toBe('auction');
    expect(engine.advance(state, BID_AT + 3_450).deadline).toBe(BID_AT + 3_500);
    state = advance(state, BID_AT + 3_500);
    expect(state.phase).toBe('result');
    expect(state.history).toEqual([{ auction: 1, winner: 'p1', tenths: 34 }]);
    expect(seatAt(state, 0)).toMatchObject({ budgetMs: budgetMs - 1_000, markers: 0 });
    expect(seatAt(state, 1)).toMatchObject({ budgetMs: budgetMs - 3_400, markers: 1 });
  });

  it('voids the 표식 when the last releases fall on the same tenth, and wins it when the next one is missed', () => {
    const base = advance(pressed(2, [0, 1]), BID_AT);
    let tie = release(base, 0, BID_AT + 5010);
    tie = release(tie, 1, BID_AT + 5090);
    tie = advance(tie, BID_AT + 5100);
    expect(tie.history).toEqual([{ auction: 1, winner: null, tenths: 50 }]);
    expect(tie.seats.map((seat) => [seat.markers, seat.budgetMs])).toEqual([
      [0, budgetMs - 5000],
      [0, budgetMs - 5000],
    ]);

    // the second release lands in the next tenth: the first hand let go alone and the second is the last, for 5.1 s
    let late = release(base, 0, BID_AT + 5010);
    late = advance(late, BID_AT + 5100);
    expect(late.phase).toBe('auction');
    late = release(late, 1, BID_AT + 5110);
    late = advance(late, BID_AT + 5200);
    expect(late.history[0]).toEqual({ auction: 1, winner: 'p1', tenths: 51 });
    expect(late.seats.map((seat) => seat.budgetMs)).toEqual([budgetMs - 5000, budgetMs - 5100]);
    // the auction is over, so a further release is refused
    expect(refusal(late, 1, { type: 'release' }, BID_AT + 5200)).toBeTruthy();
  });

  it('voids a three-seat auction when two hands are still the last on one tenth', () => {
    let state = advance(pressed(3, [0, 1, 2]), BID_AT);
    state = release(state, 0, BID_AT + 3000);
    state = release(state, 1, BID_AT + 8010);
    state = release(state, 2, BID_AT + 8070);
    state = advance(state, BID_AT + 8100);
    expect(state.history[0]).toMatchObject({ winner: null });
    expect(state.seats.map((seat) => seat.budgetMs)).toEqual([
      budgetMs - 3000,
      budgetMs - 8000,
      budgetMs - 8000,
    ]);
  });

  it('lets go a seat whose budget runs out at that instant, with a late advance changing nothing but the clock', () => {
    const state = pressed(2, [0, 1]);
    seatAt(state, 1).budgetMs = 3000;
    const stepped = advance(state, BID_AT);
    // the exhaustion is at 3000 into the bid; seat 0 still holds, so the auction goes on
    expect(engine.advance(stepped, BID_AT).deadline).toBe(BID_AT + 3000);
    const dry = advance(stepped, BID_AT + 3000);
    expect(dry.phase).toBe('auction');
    expect(seatAt(dry, 1).holding).toBe(false);
    const exact = advance(release(dry, 0, BID_AT + 7000), BID_AT + 7100);
    expect(exact.history).toEqual([{ auction: 1, winner: 'p0', tenths: 70 }]);
    expect(seatAt(exact, 1).budgetMs).toBe(0);
    expect(seatAt(exact, 0).budgetMs).toBe(budgetMs - 7000);
    // a late call lets the dry seat go at its own instant and changes nothing but the clock
    const late = advance(stepped, BID_AT + 99_000);
    expect(late.phase).toBe('auction');
    expect(late.auction.releases).toEqual([{ seat: 1, at: BID_AT + 3000 }]);
  });

  it('lets go a sole hand whose budget runs out, and it takes the 표식 with that spending', () => {
    const state = pressed(3, [0]);
    seatAt(state, 0).budgetMs = 3000;
    const settled = advance(advance(state, BID_AT), BID_AT + 3100);
    expect(settled.history).toEqual([{ auction: 1, winner: 'p0', tenths: 30 }]);
    expect(seatAt(settled, 0)).toMatchObject({ budgetMs: 0, markers: 1 });
  });

  it('voids the auction when two seats run dry on the same tenth', () => {
    const state = pressed(2, [0, 1]);
    seatAt(state, 0).budgetMs = 2000;
    seatAt(state, 1).budgetMs = 2000;
    const settled = advance(advance(state, BID_AT), BID_AT + 2100);
    expect(settled.history[0]).toMatchObject({ winner: null });
    expect(settled.seats.map((seat) => seat.budgetMs)).toEqual([0, 0]);
  });

  it('counts an auction nobody bids in as played, with no winner', () => {
    const state = advance(advance(start(3), COUNT_AT), BID_AT);
    expect(state.phase).toBe('result');
    expect(state.history).toEqual([{ auction: 1, winner: null, tenths: 0 }]);
    expect(state.seats.every((seat) => seat.markers === 0 && seat.budgetMs === budgetMs)).toBe(
      true,
    );
    const next = advance(state, BID_AT + resultMs);
    expect(next.phase).toBe('auction');
    expect(next.auction).toMatchObject({ index: 2, openedAt: BID_AT + resultMs });
  });

  it('refuses a press after the count has started, with no time left, and a release when not holding', () => {
    const state = advance(start(2), COUNT_AT);
    expect(refusal(state, 0, { type: 'hold' }, COUNT_AT + 10)).toMatch(/카운트/);
    // a press at the very instant the count starts is late too
    expect(refusal(start(2), 0, { type: 'hold' }, COUNT_AT)).toMatch(/카운트/);
    const dry = start(2);
    seatAt(dry, 0).budgetMs = 0;
    expect(refusal(dry, 0, { type: 'hold' }, 100)).toMatch(/남지 않았어요/);
    expect(refusal(start(2), 0, { type: 'release' }, 100)).toMatch(/누르고 있지 않아요/);
    expect(refusal(start(2), 0, { type: 'golden-probe' }, 100)).toBeTruthy();
    expect(refusal(hold(start(2), 0), 0, { type: 'hold' }, 200)).toMatch(/이미/);
  });

  it('lets a seat press, let go and press again before the count', () => {
    let state = hold(start(2), 0, 100);
    state = release(state, 0, 200);
    expect(seatAt(state, 0).holding).toBe(false);
    state = hold(state, 0, 300);
    expect(seatAt(state, 0)).toMatchObject({ holding: true, heldSince: 300 });
  });

  it('settles a seat that walks out: it lets go at that moment and passes every later auction', () => {
    let state = advance(pressed(2, [0, 1]), BID_AT);
    state = advance(state, BID_AT + 2000);
    const left = engine.leave(state, 0, BID_AT + 2050).state;
    expect(seatAt(left, 0).left).toBe(true);
    // seat 1 still holds, so the auction goes on until it lets go
    expect(advance(left, BID_AT + 2100).phase).toBe('auction');
    const done = advance(release(left, 1, BID_AT + 6000), BID_AT + 6100);
    expect(done.history[0]).toMatchObject({ winner: 'p1', tenths: 60 });
    expect(
      refusal(advance(done, BID_AT + 6100 + resultMs), 0, { type: 'hold' }, 40_000),
    ).toBeTruthy();
  });

  it("keeps every budget out of every view until the final ranking, the viewer's own included", () => {
    let state = advance(pressed(2, [0, 1]), BID_AT);
    state = release(state, 0, BID_AT + 4000);
    state = release(state, 1, BID_AT + 5000);
    state = advance(state, BID_AT + 5100);
    for (const viewer of [0, 1, 'spectator'] as const) {
      const json = JSON.stringify(engine.view(state, viewer));
      expect(json).not.toContain('budget');
      expect(json).not.toContain('heldSince');
    }
    // only the winner is announced, with how long the auction ran; the bids stay secret
    const table = (engine.view(state, 'spectator') as { table: { last: unknown } }).table;
    expect(table.last).toEqual({ auction: 1, winner: 'p1', tenths: 50 });
    expect(JSON.stringify(table)).not.toContain('"p0","holding"');
  });

  it('shows a seat only its own button state during the auction', () => {
    const state = hold(start(3), 1);
    const mine = (engine.view(state, 1) as { table: { me?: { holding: boolean } } }).table.me;
    const other = (engine.view(state, 0) as { table: { me?: { holding: boolean } } }).table.me;
    expect(mine?.holding).toBe(true);
    expect(other?.holding).toBe(false);
    const json = JSON.stringify(engine.view(state, 0));
    expect(json).not.toMatch(/"holding":true/);
    expect(
      (engine.view(state, 'spectator') as { table: { me?: unknown } }).table.me,
    ).toBeUndefined();
  });

  it('ranks by 표식, then remaining budget, and shares a rank when both are equal', () => {
    // nobody ever presses: nineteen empty auctions end the match with every seat equal
    let state = start(3);
    let now = 0;
    for (let index = 0; index < auctions; index += 1) {
      now = state.auction.openedAt;
      state = advance(advance(state, now + COUNT_AT), now + BID_AT);
      if (state.phase === 'result') state = advance(state, now + BID_AT + resultMs);
    }
    expect(state.phase).toBe('finished');
    expect(state.history).toHaveLength(auctions);
    expect(state.seats.map((seat) => seat.rank)).toEqual([1, 1, 1]);
    expect(engine.result(state)?.scores).toEqual([1, 1, 1]);

    // the last auction ends with seats on different 표식 and budgets: 6 first, then 5 and 5 split by budget
    const last = start(3);
    seatAt(last, 0).markers = 5;
    seatAt(last, 1).markers = 5;
    seatAt(last, 1).budgetMs = budgetMs - 4000;
    seatAt(last, 2).markers = 6;
    last.auction.index = auctions;
    const final = advance(last, last.auction.countEndsAt);
    expect(final.phase).toBe('finished');
    expect(final.seats.map((seat) => seat.rank)).toEqual([2, 3, 1]);
    expect(final.ranked).toEqual(['p2', 'p0', 'p1']);
    // the final ranking is the one place budgets are shown
    const shown = engine.view(final, 'spectator') as { table: { seats: { budgetMs?: number }[] } };
    expect(shown.table.seats.map((entry) => entry.budgetMs)).toEqual([
      budgetMs,
      budgetMs - 4000,
      budgetMs,
    ]);

    const tied = start(2);
    seatAt(tied, 0).markers = 3;
    seatAt(tied, 1).markers = 3;
    tied.auction.index = auctions;
    const equal = advance(tied, tied.auction.countEndsAt);
    expect(equal.seats.map((seat) => seat.rank)).toEqual([1, 1]);
  });
});

describe('hold-bid determinism and state', () => {
  it('keeps the state plain data and plays the same match from the same seed', () => {
    const play = (seed: number) => {
      let step = engine.create({ botDifficulty: 'normal' }, seed, seatsOf(3, 'normal'), 0);
      let now = 0;
      let guard = 0;
      while (step.deadline !== null && guard++ < 20_000) {
        now = step.deadline;
        step = engine.advance(step.state, now);
        if (guard % 50 === 0) expect(JSON.parse(JSON.stringify(step.state))).toEqual(step.state);
      }
      return step.state;
    };
    expect(play(5)).toEqual(play(5));
    expect(play(5).seats.map((seat) => seat.markers)).not.toEqual(
      play(6).seats.map((seat) => seat.markers),
    );
  });

  it('plays on from a room the engine saved before seats kept their bids', () => {
    // saved by the engine at ee760bd7, also version 1, after the first auction: a person and two computers, no bids
    const saved = structuredClone(BASE_SAVE) as unknown as HoldState;
    const step = engine.advance(saved, BASE_SAVE.dueAt);
    expect(step.state.phase).toBe('auction');
    expect(step.state.auction.index).toBe(2);
    expect(step.state.seats.map((seat) => seat.bids.length)).toEqual([0, 2, 2]);
    for (const seat of step.state.seats.filter((one) => one.bot)) {
      expect(ownBudget(seat.bids, step.state.history, seat.id)).toBe(seat.budgetMs);
    }
    expect(runOut(step.state, step.deadline).history).toHaveLength(auctions);
  });

  it('rebuilds a missing record so every computer reckons what it has left, in a pause and in an auction', () => {
    const strip = (state: HoldState) => {
      const copy = structuredClone(state) as unknown as { seats: Partial<HoldSeat>[] };
      for (const seat of copy.seats) delete seat.bids;
      return copy as unknown as HoldState;
    };
    const seats: SeatInfo[] = [
      { name: '사람', bot: false },
      ...(['normal', 'hard', 'expert'] as const).map((level) => ({
        name: level,
        bot: true,
        botDifficulty: level,
      })),
    ];
    let step = engine.create({}, 4, seats, 0);
    const phases = new Set<string>();
    for (let turn = 0; step.deadline !== null; turn += 1) {
      const now = step.deadline;
      const next = engine.advance(step.state, now);
      if (turn % 7 === 0) {
        phases.add(step.state.phase);
        const rebuilt = engine.advance(strip(step.state), now).state;
        for (const seat of rebuilt.seats.filter((one) => one.bot)) {
          expect(ownBudget(seat.bids, rebuilt.history, seat.id)).toBe(seat.budgetMs);
        }
        // the rebuilt record reckons the same, so the play goes on exactly as with the kept one
        expect(strip(rebuilt)).toEqual(strip(next.state));
      }
      step = next;
    }
    expect(phases).toEqual(new Set(['auction', 'result']));
  });
});

/** A 버티는 손 room as the engine at ee760bd7 saved it, before `HoldSeat.bids` existed (T326). */
const BASE_SAVE = {
  rng: { value: 2630631676 },
  phase: 'result',
  turn: 2,
  seats: [
    {
      id: 'p0',
      name: '사람',
      bot: false,
      budgetMs: 597000,
      markers: 0,
      wins: [],
      holding: false,
      heldSince: null,
    },
    {
      id: 'p1',
      name: '보통봇',
      bot: true,
      botDifficulty: 'normal',
      budgetMs: 576900,
      markers: 0,
      wins: [],
      holding: false,
      heldSince: null,
    },
    {
      id: 'p2',
      name: '고수봇',
      bot: true,
      botDifficulty: 'expert',
      budgetMs: 576900,
      markers: 1,
      wins: [1],
      holding: false,
      heldSince: null,
    },
  ],
  auction: {
    index: 1,
    openedAt: 0,
    startedAt: 4000,
    countEndsAt: 9000,
    stage: 'bid',
    releases: [
      { seat: 0, at: 12000 },
      { seat: 1, at: 32100 },
    ],
    plans: [
      null,
      { holdAt: 1500, releaseAt: 32100, pressed: true },
      { holdAt: 600, releaseAt: 609000, pressed: true },
    ],
    endTenth: 231,
  },
  history: [{ auction: 1, winner: 'p2', tenths: 231 }],
  ranked: [],
  log: ['1번째 경매 · 고수봇 (봇) 승리'],
  dueAt: 36200,
};

/** Runs a match through `advance` alone; the clock jumps from deadline to deadline. */
function runOut(first: HoldState, deadline: number | null) {
  let state = first;
  let next = deadline;
  let steps = 0;
  while (state.phase !== 'finished') {
    if (next === null || steps++ > 50_000) throw new Error('the match stalled');
    const step = engine.advance(state, next);
    state = step.state;
    next = step.deadline;
  }
  return state;
}

describe('hold-bid bots', () => {
  it('has a parameter row for every level and a bot that presses and lets go at its planned instants', () => {
    expect(Object.keys(HOLD_LEVELS)).toEqual([...BOT_LEVEL_IDS]);
    const step = engine.create({}, 3, seatsOf(2, 'expert'), 0);
    const plans = step.state.auction.plans;
    expect(plans.some(Boolean)).toBe(true);
    for (const [index, plan] of plans.entries()) {
      if (!plan) continue;
      expect(plan.holdAt).toBeLessThan(COUNT_AT);
      expect(plan.releaseAt).toBeGreaterThan(BID_AT - 1);
      expect((plan.releaseAt - BID_AT) % tenthMs).toBe(0);
      const before = advance(step.state, plan.holdAt - 1);
      expect(seatAt(before, index).holding).toBe(false);
      const pressedState = advance(step.state, plan.holdAt);
      expect(seatAt(pressedState, index).holding).toBe(true);
      // still holding the moment before the chosen instant, let go at it
      const bid = advance(step.state, plan.releaseAt - 1);
      const gone = advance(step.state, plan.releaseAt);
      const released = (state: HoldState) =>
        state.auction.releases.some((entry) => entry.seat === index);
      expect(released(bid)).toBe(false);
      expect(released(gone) || gone.phase !== 'auction' || gone.auction.index > 1).toBe(true);
    }
  });

  for (const seats of [2, 6]) {
    it(`finishes an all-bot table of ${String(seats)} seats at every level with a valid result`, () => {
      for (const level of BOT_LEVEL_IDS) {
        const first = engine.create({ botDifficulty: level }, 11, seatsOf(seats, level), 0);
        const state = runOut(first.state, first.deadline);
        expect(state.history).toHaveLength(auctions);
        const result = engine.result(state);
        expect(result?.scores).toHaveLength(seats);
        expect(Math.max(...(result?.scores ?? []))).toBe(1);
        for (const seat of state.seats) {
          expect(seat.budgetMs).toBeGreaterThanOrEqual(0);
          expect(seat.budgetMs % tenthMs).toBe(0);
          expect(seat.rank).toBeGreaterThanOrEqual(1);
          // a computer's reckoning from its own bids and the announced results is what it really has left
          expect(seat.bids).toHaveLength(auctions);
          expect(ownBudget(seat.bids, state.history, seat.id)).toBe(seat.budgetMs);
        }
        expect(state.seats.reduce((sum, seat) => sum + seat.markers, 0)).toBe(
          state.history.filter((record) => record.winner !== null).length,
        );
      }
    });
  }

  it('plans the first auction with 19 auctions left and the last with 1', () => {
    const seats: SeatInfo[] = [
      { name: '봇', bot: true, botDifficulty: 'normal' },
      { name: '사람', bot: false },
    ];
    // the computer's bid is the first draw from the seed's generator
    const first = engine.create({}, 4, seats, 0).state;
    const opening = sightOf(first, seatAt(first, 0), 1);
    expect(opening.left).toBe(auctions);
    const firstBid = (first.auction.plans[0]?.releaseAt ?? 0) - first.auction.countEndsAt;
    expect(firstBid).toBe(bidOf(createRng(4), opening));
    expect(firstBid).not.toBe(bidOf(createRng(4), { ...opening, left: auctions + 1 }));

    // the pause after auction 18, which no seat bid in: the next to open is the last
    const pause = structuredClone(first);
    pause.phase = 'result';
    pause.dueAt = 50_000;
    pause.auction.index = auctions - 1;
    pause.history = Array.from({ length: auctions - 1 }, (_, index) => ({
      auction: index + 1,
      winner: null,
      tenths: 0,
    }));
    seatAt(pause, 0).bids = Array.from({ length: auctions - 1 }, () => 0);
    const last = advance(pause, 50_000);
    expect(last.auction.index).toBe(auctions);
    const closing = sightOf(last, seatAt(last, 0), auctions);
    expect(closing.left).toBe(1);
    const lastBid = (last.auction.plans[0]?.releaseAt ?? 0) - last.auction.countEndsAt;
    expect(lastBid).toBe(bidOf(structuredClone(pause.rng), closing));
    expect(lastBid).not.toBe(bidOf(structuredClone(pause.rng), { ...closing, left: 2 }));
  });

  it('bids from its own bids and the announced results, never from its hidden balance', () => {
    // one computer of every level at one table
    const seats: SeatInfo[] = BOT_LEVEL_IDS.map((level) => ({
      name: level,
      bot: true,
      botDifficulty: level,
    }));
    const step = engine.create({}, 21, seats, 0);
    let state = step.state;
    let next = step.deadline;
    const planned = new Set<number>();
    while (state.phase !== 'finished') {
      if (next === null) throw new Error('the match stalled');
      if (state.phase === 'result') {
        // in each pause a seat's reckoning is its real balance, and changing only the hidden balances leaves the
        // next auction's plans as they were
        for (const seat of state.seats) {
          expect(sightOf(state, seat, state.auction.index + 1).budgetMs).toBe(seat.budgetMs);
        }
        const hidden = structuredClone(state);
        for (const seat of hidden.seats) {
          if (seat.budgetMs >= 2 * tenthMs) {
            seat.budgetMs = Math.floor(seat.budgetMs / 2 / tenthMs) * tenthMs;
          }
        }
        const plans = advance(state, next).auction.plans;
        expect(advance(hidden, next).auction.plans).toEqual(plans);
        plans.forEach((plan, index) => plan && planned.add(index));
      }
      const moved = engine.advance(state, next);
      state = moved.state;
      next = moved.deadline;
    }
    // every level bid after a pause at least once, so each was compared
    expect(planned.size).toBe(BOT_LEVEL_IDS.length);
  });

  it('charges a rival the running time only for the auctions it won when a computer reads the public record', () => {
    const level: BotLevel = 'expert';
    const record = (winner: string) =>
      [1, 2, 3].map((auction) => ({ auction, winner, tenths: 1000 }));
    const sight = (history: ReturnType<typeof record>) => ({
      level,
      budgetMs,
      left: 5,
      markers: 0,
      history,
      seats: [
        { id: 'p0', markers: 0 },
        { id: 'p1', markers: 0 },
      ],
      self: 'p0',
    });
    const bids = (history: ReturnType<typeof record>) =>
      Array.from({ length: 60 }, (_, seed) => bidOf(createRng(seed + 1), sight(history)));
    // the rival won three auctions of 100 s: it has at most 300 s left, which a bid of 300.1 s outlasts
    const outlast = 300_000 + tenthMs;
    const afterRivalWon = bids(record('p1'));
    expect(afterRivalWon).toContain(outlast);
    // the rival lost them: what it spent is unknown, so with two seats it is still charged nothing and no bid is
    // sized to outlast it
    expect(bids(record('p0'))).not.toContain(outlast);
  });

  it('lets expert take more 표식 than beginner in at least 7 of 10 seeded two-seat matches', () => {
    let wins = 0;
    for (let seed = 1; seed <= 10; seed += 1) {
      // the seats and the first mover rotate with the seed
      const expertSeat = seed % 2;
      const seats: SeatInfo[] = [0, 1].map((index) => ({
        name: `자리${String(index + 1)}`,
        bot: true,
        botDifficulty: index === expertSeat ? 'expert' : 'beginner',
      }));
      const first = engine.create({}, seed * 7919, seats, 0);
      const state = runOut(first.state, first.deadline);
      const [expert, beginner] = [expertSeat, 1 - expertSeat].map((index) => seatAt(state, index));
      if ((expert?.markers ?? 0) > (beginner?.markers ?? 0)) wins += 1;
    }
    expect(wins).toBeGreaterThanOrEqual(7);
  });
});

describe('hold-bid catalogue entry', () => {
  it('lists hold-bid in the legend bundle with its origin and no steps', async () => {
    const game = GAME_BY_ID.get('hold-bid');
    expect(game).toMatchObject({
      bundle: 'legend',
      season: 2,
      name: '버티는 손',
      seats: 6,
      minSeats: 2,
      cover: '/assets/covers/hold-bid.webp',
      format: '경매 19회 · 자리마다 10분',
    });
    expect(game && gameOrigin(game)).toBe('시즌 2 · 4화 · 2일차 감옥 매치');
    expect(game?.inducted).toBeTruthy();
    expect(BROADCAST_ROUNDS['hold-bid']).toBe(19);
    expect(GAME_LEVELS['hold-bid']).toEqual({ none: true });
    expect((await loadEngine('hold-bid')).id).toBe('hold-bid');
  });
});
