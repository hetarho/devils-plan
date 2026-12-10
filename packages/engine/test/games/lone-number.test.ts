import { describe, expect, it } from 'vitest';
import type { BotLevel } from '../../src/bots.ts';
import { GAME_BY_ID, gameOrigin } from '../../src/catalog.ts';
import engine, {
  RESULT_MS,
  STEP_MS,
  SURVIVAL_ROUNDS,
  type LoneAction,
  type LoneSeat,
  type LoneState,
} from '../../src/games/lone-number.ts';
import { UNAVAILABLE } from '../../src/games/shared/match.ts';
import { GAME_LEVELS } from '../../src/levels.ts';
import { loadEngine } from '../../src/registry.ts';
import { isRejection, type SeatInfo } from '../../src/types.ts';

import { expectGolden } from '../golden.ts';
import { asRecorded, goldenRecords, recordName } from './replay.ts';

describe('lone-number golden records', () => {
  it.each(goldenRecords('lone-number').map((record) => [recordName(record), record] as const))(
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

const start = (count: number, seed = 1, level?: BotLevel) =>
  engine.create({}, seed, seatsOf(count, level), 0).state;

const accept = (state: LoneState, seat: number, action: LoneAction, now = 0): LoneState => {
  const result = engine.act(state, seat, action, now);
  if (isRejection(result)) throw new Error(result.reason);
  return result.state;
};

const refusal = (state: LoneState, seat: number, action: unknown, now = 0): string => {
  const result = engine.act(state, seat, action, now);
  if (!isRejection(result)) throw new Error('expected a refusal');
  return result.reason;
};

const seatAt = (state: LoneState, index: number): LoneSeat => {
  const seat = state.seats[index];
  if (!seat) throw new Error(`no seat ${String(index)}`);
  return seat;
};

/** Every seat puts out the given pairs and keeps the given cards; one hand-built round. */
function playRound(
  state: LoneState,
  outs: [number, number][],
  keeps: number[],
  now = 0,
): LoneState {
  let next = state;
  outs.forEach(([left, right], seat) => {
    next = accept(next, seat, { type: 'putOut', left, right }, now);
  });
  keeps.forEach((card, seat) => {
    next = accept(next, seat, { type: 'keep', card }, now);
  });
  return next;
}

/** Runs the match through `advance` alone until it ends; returns the final state and the clock. */
function runOut(first: LoneState, deadline: number | null = 0) {
  let state = first;
  let now = 0;
  let next = deadline;
  let steps = 0;
  while (state.phase !== 'finished') {
    if (next === null || steps++ > 5000) throw new Error('the match stalled');
    now = Math.max(now, next);
    const step = engine.advance(state, now);
    state = step.state;
    next = step.deadline;
  }
  return { state, now };
}

describe('lone-number rules', () => {
  it('deals every seat the cards 1 to 8 and opens the first put-out step for 30 seconds', () => {
    const step = engine.create({}, 7, seatsOf(5), 1000);
    expect(step.state.seats.every((seat) => seat.hand.join() === '1,2,3,4,5,6,7,8')).toBe(true);
    expect(step.state.phase).toBe('out');
    expect(step.deadline).toBe(1000 + STEP_MS);
    expect(STEP_MS).toBe(30_000);
  });

  it('scores the lowest number nobody else kept with a marker and voids duplicates', () => {
    // seats keep 1, 1, 3, 2, 4: the two 1s are void, so 2 is the lowest remaining number
    let state = start(5);
    state = playRound(
      state,
      [
        [1, 5],
        [1, 6],
        [3, 7],
        [2, 8],
        [4, 5],
      ],
      [1, 1, 3, 2, 4],
    );
    expect(state.phase).toBe('result');
    expect(state.last).toMatchObject({ winner: 'p3', number: 2, voided: [1] });
    expect(seatAt(state, 3)).toMatchObject({ points: 2, markers: 1, wins: [1] });
    expect(seatAt(state, 0)).toMatchObject({ points: 0, markers: 0 });
  });

  it('gives an all-void round no winner but still uses the cards', () => {
    let state = start(3);
    state = playRound(
      state,
      [
        [2, 5],
        [2, 6],
        [2, 7],
      ],
      [2, 2, 2],
    );
    expect(state.last).toMatchObject({ winner: null, number: null, voided: [2] });
    expect(state.seats.every((seat) => seat.points === 0 && seat.markers === 0)).toBe(true);
    expect(seatAt(state, 0).used).toEqual([2]);
    expect(seatAt(state, 0).waiting).toBe(5);
  });

  it('lets the kept card leave and the other card wait one round before it returns', () => {
    let state = start(3);
    state = playRound(
      state,
      [
        [1, 5],
        [2, 6],
        [3, 7],
      ],
      [1, 2, 3],
    );
    const first = seatAt(state, 0);
    expect(first.used).toEqual([1]);
    expect(first.waiting).toBe(5);
    expect(first.hand).toEqual([2, 3, 4, 6, 7, 8]);
    state = engine.advance(state, RESULT_MS).state;
    expect(state.round).toBe(2);
    // the waiting card cannot be put out in round two
    expect(refusal(state, 0, { type: 'putOut', left: 5, right: 2 }, RESULT_MS)).toContain(
      '손에 있는',
    );
    state = accept(state, 0, { type: 'putOut', left: 2, right: 3 }, RESULT_MS);
    state = accept(state, 1, { type: 'putOut', left: 1, right: 3 }, RESULT_MS);
    state = accept(state, 2, { type: 'putOut', left: 4, right: 8 }, RESULT_MS);
    for (const [seat, card] of [2, 3, 4].entries()) {
      state = accept(state, seat, { type: 'keep', card }, RESULT_MS);
    }
    // seat 0 kept 2 and put 3 on the wait; 5 came back
    const after = seatAt(state, 0);
    expect(after.used).toEqual([1, 2]);
    expect(after.waiting).toBe(3);
    expect(after.hand).toEqual([4, 5, 6, 7, 8]);
  });

  it('deals every hand 1 to 8 again after rounds 6 and 12, and not before', () => {
    let state = engine.create({}, 3, seatsOf(7, 'beginner'), 0).state;
    let now = 0;
    const checked: number[] = [];
    while (state.phase !== 'finished') {
      if (
        state.phase === 'out' &&
        [7, 13].includes(state.round) &&
        !checked.includes(state.round)
      ) {
        checked.push(state.round);
        for (const seat of state.seats.filter((candidate) => candidate.rank === undefined)) {
          expect(seat.hand).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
          expect(seat.waiting).toBeNull();
          expect(seat.used).toEqual([]);
        }
      }
      if (state.phase === 'out' && [2, 6, 12].includes(state.round)) {
        // inside a cycle the hands stay short
        expect(state.seats.find((seat) => seat.rank === undefined)?.used.length).toBeGreaterThan(0);
      }
      const step = engine.advance(state, now);
      state = step.state;
      now = step.deadline ?? now;
    }
    expect(checked).toEqual([7, 13]);
  });

  it('exports the survival rounds of every seat count', () => {
    expect(SURVIVAL_ROUNDS[7]).toEqual({ exits: [3, 6, 9, 12], last: 18 });
    expect(SURVIVAL_ROUNDS[6]).toEqual({ exits: [3, 6, 9], last: 15 });
    expect(SURVIVAL_ROUNDS[5]).toEqual({ exits: [3, 6], last: 12 });
    expect(SURVIVAL_ROUNDS[4]).toEqual({ exits: [3], last: 9 });
    expect(SURVIVAL_ROUNDS[3]).toEqual({ exits: [], last: 6 });
  });

  /** A four-seat table at the keep step of survival round 3 with everyone keeping 2, so no one wins the round. */
  const survivalRound = (
    totals: { points: number; markers: number; wins: number[] }[],
    seed = 1,
  ): LoneState => {
    const state = start(4, seed);
    Object.assign(state, { round: 3, phase: 'keep' });
    state.seats.forEach((seat, index) => {
      Object.assign(seat, totals[index], { out: [2, 5 + index], kept: index === 3 ? null : 2 });
    });
    return accept(state, 3, { type: 'keep', card: 2 });
  };

  it('ranks the leaving seat by points plus markers, then markers, then the later win, then a lot', () => {
    const idle = { points: 0, markers: 0, wins: [] };
    // total 9 against 8: the highest total leaves
    expect(
      survivalRound([
        { points: 5, markers: 3, wins: [1] },
        { points: 6, markers: 3, wins: [2] },
        idle,
        idle,
      ]).ranked,
    ).toEqual(['p1']);
    // equal totals: more markers
    expect(
      survivalRound([
        { points: 5, markers: 3, wins: [1] },
        { points: 6, markers: 2, wins: [2] },
        idle,
        idle,
      ]).ranked,
    ).toEqual(['p0']);
    // equal totals and markers: the more recent win
    expect(
      survivalRound([
        { points: 5, markers: 2, wins: [1, 2] },
        { points: 5, markers: 2, wins: [1, 3] },
        idle,
        idle,
      ]).ranked,
    ).toEqual(['p1']);
    // everything equal: a seeded lot among the tied seats only, the same for a seed
    const tied = { points: 5, markers: 2, wins: [1, 3] };
    const lots = Array.from(
      { length: 30 },
      (_, seed) => survivalRound([tied, { ...tied }, idle, idle], (seed + 1) * 104729).ranked[0],
    );
    expect(new Set(lots)).toEqual(new Set(['p0', 'p1']));
    expect(survivalRound([tied, { ...tied }, idle, idle], 4).ranked).toEqual(
      survivalRound([tied, { ...tied }, idle, idle], 4).ranked,
    );
  });

  it('resets the others points at a survival round and keeps their markers', () => {
    let state = start(4);
    let now = 0;
    for (let round = 1; round <= 3; round += 1) {
      // seat 0 keeps the lower of its cards, the others the higher, so seat 0 wins whenever the others clash
      const outs = state.seats.map(
        (seat) => [seat.hand[0] ?? 0, seat.hand[1] ?? 0] as [number, number],
      );
      state = playRound(
        state,
        outs,
        outs.map((out, index) => (index === 0 ? out[0] : out[1])),
        now,
      );
      now += RESULT_MS;
      if (round < 3) state = engine.advance(state, now).state;
    }
    expect(state.ranked).toHaveLength(1);
    const stay = state.seats.filter((seat) => seat.rank === undefined);
    expect(stay).toHaveLength(3);
    expect(stay.every((seat) => seat.points === 0)).toBe(true);
    expect(state.seats.reduce((sum, seat) => sum + seat.markers, 0)).toBeGreaterThan(0);
    // a leaving seat is out of the next rounds
    state = engine.advance(state, now).state;
    expect(state.round).toBe(4);
    expect(
      refusal(
        state,
        state.seats.findIndex((seat) => seat.rank !== undefined),
        { type: 'putOut', left: 1, right: 2 },
        now,
      ),
    ).toBe(UNAVAILABLE);
  });

  it('draws a random legal choice for a seat that lets the 30 seconds run out', () => {
    let state = start(3, 5);
    state = accept(state, 0, { type: 'putOut', left: 1, right: 2 });
    const late = engine.advance(state, STEP_MS);
    expect(late.state.phase).toBe('keep');
    for (const seat of late.state.seats) {
      expect(seat.out).not.toBeNull();
      const [a, b] = seat.out ?? [0, 0];
      expect(a).toBeLessThan(b);
      expect(seat.hand).toContain(a);
      expect(seat.hand).toContain(b);
    }
    expect(seatAt(late.state, 0).out).toEqual([1, 2]);
    const keep = engine.advance(late.state, STEP_MS + STEP_MS);
    expect(keep.state.phase).toBe('result');
    for (const seat of keep.state.seats) expect(seat.out).toContain(seat.used[0]);
  });

  it('refuses a card out of hand, two equal cards, a late move and a keep outside the pair', () => {
    const state = start(3);
    expect(refusal(state, 0, { type: 'putOut', left: 2, right: 2 })).toContain('서로 다른');
    expect(refusal(state, 0, { type: 'putOut', left: 2, right: 9 })).toContain('서로 다른');
    expect(refusal(state, 0, { type: 'keep', card: 1 })).toBe(UNAVAILABLE);
    expect(refusal(state, 0, { type: 'nothing' })).toBe(UNAVAILABLE);
    const out = accept(state, 0, { type: 'putOut', left: 1, right: 2 });
    expect(refusal(out, 0, { type: 'putOut', left: 3, right: 4 })).toContain('이미');
    const keep = playRound(
      state,
      [
        [1, 2],
        [3, 4],
        [5, 6],
      ],
      [],
    );
    expect(keep.phase).toBe('keep');
    expect(refusal(keep, 0, { type: 'keep', card: 5 })).toContain('낸 두 장');
  });

  it('lets a seat that walked out play on at random', () => {
    let state = start(3, 2);
    state = engine.leave(state, 1, 0).state;
    expect(seatAt(state, 1).left).toBe(true);
    expect(seatAt(state, 1).out).not.toBeNull();
    const { state: done } = runOut(state, STEP_MS);
    expect(done.result?.scores.p1).toBe(0);
  });
});

describe('lone-number tables', () => {
  const survivors = (count: number) => {
    const table = SURVIVAL_ROUNDS[count as 3 | 4 | 5 | 6 | 7];
    return { table, rounds: table.last };
  };

  it.each([3, 4, 5, 6, 7])(
    'plays a seeded %i-seat all-bot table to a full ranking with the survival rounds in place',
    (count) => {
      for (const seed of [11, 12]) {
        const { state } = runOut(
          engine.create({}, seed, seatsOf(count, 'normal'), 0).state,
          STEP_MS,
        );
        const { table, rounds } = survivors(count);
        expect(state.round).toBe(rounds);
        expect(new Set(state.ranked).size).toBe(count);
        expect(state.seats.map((seat) => seat.rank).sort()).toEqual(
          Array.from({ length: count }, (_, index) => index + 1),
        );
        // the seats that left at survival rounds took the top ranks in order
        expect(state.ranked.slice(0, table.exits.length)).toEqual(
          state.log
            .filter((line) => line.includes('탁자를 떠나요'))
            .map((line) => state.seats.find((seat) => line.includes(seat.name + ' (봇)'))?.id),
        );
        expect(state.result?.ranking).toEqual(state.ranked);
        const result = engine.result(state);
        expect(result?.scores).toHaveLength(count);
        expect(Math.max(...(result?.scores ?? []))).toBe(1);
        expect(Math.min(...(result?.scores ?? []))).toBe(0);
      }
    },
  );

  it('runs the exits at rounds 3, 6, 9 and 12 and the last three play to round 18 on seven seats', () => {
    let state = engine.create({}, 21, seatsOf(7, 'hard'), 0).state;
    let now = 0;
    const left: number[] = [];
    let seen = 0;
    while (state.phase !== 'finished') {
      const step = engine.advance(state, now);
      state = step.state;
      now = step.deadline ?? now;
      if (state.ranked.length > seen && state.phase !== 'finished') {
        left.push(state.round);
        seen = state.ranked.length;
      }
    }
    expect(left).toEqual([3, 6, 9, 12]);
    expect(state.round).toBe(18);
    expect(state.seats.filter((seat) => seat.rank !== undefined)).toHaveLength(7);
  });

  it('reproduces the same match from the same seed with the state round-tripped through JSON', () => {
    const run = (roundTrip: boolean) => {
      let state = engine.create({}, 99, seatsOf(5, 'expert'), 0).state;
      let now = 0;
      while (state.phase !== 'finished') {
        const step = engine.advance(
          roundTrip ? (JSON.parse(JSON.stringify(state)) as LoneState) : state,
          now,
        );
        state = step.state;
        now = step.deadline ?? now;
      }
      return JSON.stringify(state);
    };
    expect(run(true)).toBe(run(false));
  });
});

describe('lone-number hidden information', () => {
  it('hides hands, waiting cards and the put-out pair until every seat has put out', () => {
    let state = start(3, 4);
    state = accept(state, 0, { type: 'putOut', left: 2, right: 7 });
    const other = JSON.stringify(engine.view(state, 1));
    const spectator = JSON.stringify(engine.view(state, 'spectator'));
    const own = engine.view(state, 0) as { table: { me: { out: number[]; hand: number[] } } };
    expect(own.table.me.out).toEqual([2, 7]);
    for (const text of [other, spectator]) {
      expect(text).not.toContain('"out":[2,7]');
      expect(text).not.toContain('"waiting":0');
    }
    // a seat's own view lists its own hand only
    expect(other.match(/"hand"/g)).toHaveLength(1);
    expect(spectator).not.toContain('"hand"');
    expect(spectator).not.toContain('"waiting"');
    const seen = engine.view(state, 1) as {
      table: { seats: { id: string; status: string; out?: number[] }[]; me: { out: unknown } };
    };
    expect(seen.table.seats[0]).toMatchObject({ status: '냈어요' });
    expect(seen.table.seats[0]?.out).toBeUndefined();
    expect(seen.table.me.out).toBeNull();
  });

  it('reveals the put-out cards together, but keeps the kept card and the card not kept hidden until the reveal', () => {
    let state = start(3, 4);
    state = playRound(
      state,
      [
        [2, 7],
        [1, 3],
        [4, 5],
      ],
      [],
    );
    interface Seen {
      table: { seats: { out?: number[]; kept?: number }[]; me: { kept: number | null } | null };
    }
    state = accept(state, 0, { type: 'keep', card: 7 });
    const rival = engine.view(state, 1) as unknown as Seen;
    const watcher = engine.view(state, 'spectator') as unknown as Seen;
    for (const seen of [rival, watcher]) {
      expect(seen.table.seats.map((seat) => seat.out)).toEqual([
        [2, 7],
        [1, 3],
        [4, 5],
      ]);
      expect(seen.table.seats.every((seat) => seat.kept === undefined)).toBe(true);
    }
    expect(JSON.stringify(watcher)).not.toContain('"kept":7');
    expect((engine.view(state, 0) as unknown as Seen).table.me?.kept).toBe(7);
    state = accept(state, 1, { type: 'keep', card: 1 });
    state = accept(state, 2, { type: 'keep', card: 4 });
    const settled = engine.view(state, 'spectator') as unknown as Seen;
    expect(settled.table.seats.map((seat) => seat.kept)).toEqual([7, 1, 4]);
  });

  it('tells the drag-and-drop view and the ordered pair from the first version by its engine version', () => {
    expect(engine.version).toBe(2);
  });

  it('keeps the left and right slots in the order they were submitted, a larger left card included', () => {
    let state = start(3, 4);
    state = accept(state, 0, { type: 'putOut', left: 7, right: 2 });
    state = accept(state, 1, { type: 'putOut', left: 3, right: 1 });
    state = accept(state, 2, { type: 'putOut', left: 4, right: 5 });
    expect(seatAt(state, 0).out).toEqual([7, 2]);
    interface Seen {
      table: { seats: { out?: number[] }[]; me: { out: number[] | null } | null };
    }
    expect((engine.view(state, 0) as unknown as Seen).table.me?.out).toEqual([7, 2]);
    for (const viewer of [1, 'spectator'] as const) {
      expect(
        (engine.view(state, viewer) as unknown as Seen).table.seats.map((seat) => seat.out),
      ).toEqual([
        [7, 2],
        [3, 1],
        [4, 5],
      ]);
    }
    // either card of the pair can still be kept, whichever slot it sits in
    expect(seatAt(accept(state, 0, { type: 'keep', card: 7 }), 0).kept).toBe(7);
    expect(seatAt(accept(state, 0, { type: 'keep', card: 2 }), 0).kept).toBe(2);
  });

  it('shows the used cards to everyone and never lists another seat hand', () => {
    let state = start(3, 4);
    state = playRound(
      state,
      [
        [2, 7],
        [1, 3],
        [4, 5],
      ],
      [7, 1, 4],
    );
    const seen = engine.view(state, 1) as { table: { seats: { used: number[] }[] } };
    expect(seen.table.seats.map((seat) => seat.used)).toEqual([[7], [1], [4]]);
    expect(JSON.stringify(engine.view(state, 'spectator'))).not.toContain('"hand"');
  });
});

describe('lone-number screen', () => {
  interface Handle {
    drag?: Record<string, unknown>;
    drop?: Record<string, unknown>;
    action?: unknown;
  }
  const groupsOf = (state: LoneState, seat: number) =>
    (engine.view(state, seat) as { groups: { label: string; controls: Handle[] }[] }).groups;

  it('puts out two cards as a drag from one hand card dropped on another, the way the generic screen submits a pair', () => {
    const state = start(3, 4);
    const [hand] = groupsOf(state, 0);
    expect(hand?.label).toBe('내 손패');
    expect(hand?.controls).toHaveLength(8);
    // every card can start the pair and complete it, and nothing waits on a handle the screen does not know
    for (const card of hand?.controls ?? []) {
      expect(card.drag).toMatchObject({ type: 'putOut' });
      expect(card.drop).toBeDefined();
      expect(card.action).toBeUndefined();
    }
    const [first, second] = hand?.controls ?? [];
    const pair = { ...first?.drag, ...second?.drop } as LoneAction;
    expect(pair).toEqual({ type: 'putOut', left: 1, right: 2 });
    const next = accept(state, 0, pair);
    expect(seatAt(next, 0).out).toEqual([1, 2]);
    expect(groupsOf(next, 0)).toEqual([]);
    // the card dropped on itself is no pair
    expect(refusal(state, 0, { ...first?.drag, ...first?.drop })).toBe(
      '서로 다른 카드 두 장을 골라 주세요.',
    );
  });

  it('keeps one of the two put-out cards with a plain action', () => {
    let state = start(3, 4);
    state = accept(state, 0, { type: 'putOut', left: 3, right: 6 });
    state = accept(state, 1, { type: 'putOut', left: 1, right: 2 });
    state = accept(state, 2, { type: 'putOut', left: 4, right: 5 });
    const [keep] = groupsOf(state, 0);
    expect(keep?.label).toBe('남길 카드');
    expect(keep?.controls.map((card) => card.action)).toEqual([
      { type: 'keep', card: 3 },
      { type: 'keep', card: 6 },
    ]);
    const next = accept(state, 0, keep?.controls[1]?.action as LoneAction);
    expect(seatAt(next, 0).kept).toBe(6);
  });
});

describe('lone-number bots', () => {
  it.each([3, 7])('finishes an all-bot table of %i at beginner and at expert', (count) => {
    for (const level of ['beginner', 'expert'] as const) {
      const { state } = runOut(engine.create({}, 5, seatsOf(count, level), 0).state, STEP_MS);
      expect(state.phase).toBe('finished');
      expect(new Set(state.ranked).size).toBe(count);
    }
  });

  it('plays only legal cards at every level', () => {
    for (const level of ['beginner', 'easy', 'normal', 'hard', 'expert'] as const) {
      let state = engine.create({}, 8, seatsOf(4, level), 0).state;
      let now = 0;
      while (state.phase !== 'finished') {
        for (const seat of state.seats) {
          if (seat.rank === undefined && seat.out) {
            expect(new Set(seat.out).size).toBe(2);
          }
        }
        const step = engine.advance(state, now);
        state = step.state;
        now = step.deadline ?? now;
      }
    }
  });

  it('ranks an expert above beginners on average over 20 seeded seven-seat tables', () => {
    const levels: BotLevel[] = ['expert', ...Array<BotLevel>(6).fill('beginner')];
    let expert = 0;
    let beginners = 0;
    for (let seed = 1; seed <= 20; seed += 1) {
      const seats: SeatInfo[] = levels.map((level, index) => ({
        name: `봇${String(index)}`,
        bot: true,
        botDifficulty: level,
      }));
      const { state } = runOut(engine.create({}, seed * 7919, seats, 0).state, STEP_MS);
      const rank = (index: number) => seatAt(state, index).rank ?? 7;
      expert += rank(0);
      beginners += [1, 2, 3, 4, 5, 6].reduce((sum, index) => sum + rank(index), 0) / 6;
    }
    expect(expert / 20).toBeLessThan(beginners / 20);
  });
});

describe('lone-number catalogue entry', () => {
  it('lists lone-number in the legend bundle with its origin and no steps', async () => {
    const game = GAME_BY_ID.get('lone-number');
    expect(game).toMatchObject({
      bundle: 'legend',
      season: 2,
      name: '외로운 숫자',
      seats: 7,
      minSeats: 3,
      cover: '/assets/covers/lone-number.webp',
    });
    expect(game && gameOrigin(game)).toBe('시즌 2 · 2화 · 1일차 감옥 매치');
    expect(game?.inducted).toBeTruthy();
    expect(GAME_LEVELS['lone-number']).toEqual({ none: true });
    expect((await loadEngine('lone-number')).id).toBe('lone-number');
  });
});
