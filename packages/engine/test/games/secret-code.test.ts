import { describe, expect, it } from 'vitest';
import engine from '../../src/games/secret-code.ts';
import { UNAVAILABLE } from '../../src/games/shared/match.ts';
import { isRejection } from '../../src/types.ts';
import { expectGolden } from '../golden.ts';
import {
  asRecorded,
  defined,
  goldenRecords,
  recordName,
  roundTripping,
  stateAt,
} from './replay.ts';

const records = goldenRecords('secret-code');
type State = Parameters<typeof engine.act>[0];

describe('secret-code golden records', () => {
  it.each(records.map((record) => [recordName(record), record] as const))(
    'reproduces %s',
    (_name, record) => {
      expectGolden(asRecorded(engine), record);
    },
  );

  it.each(records.map((record) => [recordName(record), record] as const))(
    'reproduces %s with the state round-tripped through JSON',
    (_name, record) => {
      expectGolden(roundTripping(asRecorded(engine)), record);
    },
  );

  it('does not reproduce a record from another seed', () => {
    const record = defined(records[0]);
    expect(() => {
      expectGolden(asRecorded(engine), { ...record, seed: record.seed + 1 });
    }).toThrow();
  });

  it('continues from a state restored midway and refuses a wrong move with the state unchanged', () => {
    const record = defined(records[0]);
    // The first step after the opening deal, while the problem is open for deduction.
    const middle = record.steps.findIndex(
      (_, index) =>
        index > 0 && (stateAt(asRecorded(engine), record, index) as State).phase === 'deduce',
    );
    expect(middle).toBeGreaterThan(0);
    const live = stateAt(asRecorded(engine), record, middle) as State;
    const restored = JSON.parse(JSON.stringify(live)) as State;
    const now = defined(record.steps[middle]).now;
    const next = defined(record.steps[middle + 1]);
    expect(JSON.stringify(engine.advance(restored, next.now).state)).toBe(
      JSON.stringify(engine.advance(live, next.now).state),
    );
    const before = JSON.stringify(restored);
    const refused = engine.act(restored, 0, { type: 'pick', card: 'Z9' }, now);
    expect(isRejection(refused) && refused.reason).toBe('현재 판에 있는 글자 카드를 골라 주세요.');
    const outsider = engine.act(restored, 9, { type: 'buzz' }, now);
    expect(isRejection(outsider) && outsider.reason).toBe(UNAVAILABLE);
    expect(JSON.stringify(restored)).toBe(before);
  });

  // The first step after the opening deal, with seat 0 free to mark the rack, and the time of that step.
  const opening = (): { state: State; now: number } => {
    const record = defined(records[0]);
    const index = record.steps.findIndex(
      (_, step) =>
        step > 0 && (stateAt(asRecorded(engine), record, step) as State).phase === 'deduce',
    );
    return {
      state: stateAt(asRecorded(engine), record, index) as State,
      now: defined(record.steps[index]).now,
    };
  };
  const play = (state: State, action: Parameters<typeof engine.act>[2], now: number): State => {
    const outcome = engine.act(state, 0, action, now);
    if (isRejection(outcome)) throw new Error(outcome.reason);
    return outcome.state;
  };
  const rack = (state: State): unknown[] =>
    defined(
      engine.view(state, 0).boards.find((board) => board.label === '내 등록대 · 알파벳순'),
    ).cells.map((cell) => cell.text);

  it('keeps the rack in alphabetical order however the cards are placed (GAMES-10)', () => {
    const { state: start, now } = opening();
    let state = play(start, { type: 'pick', card: 'D' }, now);
    state = play(state, { type: 'pick', card: 'B' }, now);
    expect(rack(state)).toEqual(['B', 'D', '빈 슬롯', '빈 슬롯']);
    // A card dropped on an empty slot fills the rack in order; one dropped on a card takes that card's place.
    state = play(state, { type: 'place', card: 'A', index: 3 }, now);
    expect(rack(state)).toEqual(['A', 'B', 'D', '빈 슬롯']);
    state = play(state, { type: 'place', card: 'C', index: 0 }, now);
    expect(rack(state)).toEqual(['B', 'C', 'D', '빈 슬롯']);
    // A card already on the rack stays put when dropped again, and comes off when picked.
    expect(rack(play(state, { type: 'place', card: 'B', index: 2 }, now))).toEqual(rack(state));
    state = play(state, { type: 'pick', card: 'C' }, now);
    state = play(state, { type: 'remove', index: 0 }, now);
    expect(rack(state)).toEqual(['D', '빈 슬롯', '빈 슬롯', '빈 슬롯']);
    for (const card of ['F', 'E', 'A']) state = play(state, { type: 'pick', card }, now);
    expect(rack(state)).toEqual(['A', 'D', 'E', 'F']);
    const full = engine.act(state, 0, { type: 'pick', card: 'G' }, now);
    expect(isRejection(full) && full.reason).toBe(
      '등록대가 가득 찼어요. 카드를 빼거나 바꿀 카드 위에 놓아 주세요.',
    );
  });

  it('accepts the right four cards registered in any order (GAMES-10)', () => {
    const { state: start, now } = opening();
    const { solution } = start.layout;
    let state = play(start, { type: 'buzz' }, now);
    for (const card of Array.from(solution).reverse())
      state = play(state, { type: 'pick', card }, now);
    state = play(state, { type: 'lock' }, now);
    expect(state.seats[0]?.solved).toBe(true);
    expect(state.activity).toMatchObject({ code: Array.from(solution).join(' · '), correct: true });
  });

  it('reads a typed code in any letter order and either case (GAMES-10)', () => {
    const { state: start, now } = opening();
    const typed = Array.from(start.layout.solution).reverse().join('').toLowerCase();
    let state = play(start, { type: 'buzz' }, now);
    state = play(state, { type: 'say', value: ` ${typed} ` }, now);
    expect(state.seats[0]?.solved).toBe(true);
    // Four of one card is never four cards, in any order.
    const repeated = play(start, { type: 'buzz' }, now);
    const missed = play(repeated, { type: 'say', value: 'aaaa' }, now);
    expect(missed.seats[0]?.solved).toBeFalsy();
    expect(missed.waiting).toContain('p0');
  });

  it('gives the room its result by seat index', () => {
    const record = defined(records[0]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as State;
    const legacy = defined(record.steps.at(-1)).result as { scores: Record<string, number> };
    const room = engine.result(state);
    if (!room) throw new Error('the finished match has no result');
    expect(room.scores).toEqual(state.seats.map((_, index) => legacy.scores[`p${String(index)}`]));
  });
});
