import { describe, expect, it } from 'vitest';
import engine, { type EitherAction, type EitherState } from '../../src/games/branch-choice.ts';
import memoryHands from '../../src/games/memory-hands.ts';
import { UNAVAILABLE } from '../../src/games/shared/match.ts';
import { isRejection } from '../../src/types.ts';
import { expectGolden, type GoldenRecord } from '../golden.ts';
import {
  asRecorded,
  defined,
  goldenRecords,
  recordName,
  roundTripping,
  stateAt,
} from './replay.ts';

const records = goldenRecords('branch-choice');
const recorded = asRecorded(engine);

// Memory Poker, the last stage, runs on the memory-hands engine. Until its port lands (T145) a record is replayed up
// to the step that opens that stage, and the full replay must stop there and nowhere earlier.
const pokerPorted = memoryHands.version > 0;
const phaseOf = (step: GoldenRecord['steps'][number]): unknown =>
  (step.views.spectator as { phase?: unknown } | null)?.phase;
const pokerStep = (record: GoldenRecord): number =>
  record.steps.findIndex((step) => phaseOf(step) === 'poker');
const replayable = (record: GoldenRecord): GoldenRecord =>
  pokerPorted ? record : { ...record, steps: record.steps.slice(0, pokerStep(record)) };

describe('branch-choice golden records', () => {
  it('holds every recorded seat count and bot level, each reaching Memory Poker', () => {
    expect(records.map(recordName)).toEqual([
      '2 seats, bots easy',
      '2 seats, bots hard',
      '3 seats, bots easy',
      '3 seats, bots hard',
    ]);
    for (const record of records) expect(pokerStep(record)).toBeGreaterThan(0);
  });

  it.each(records.map((record) => [recordName(record), record] as const))(
    'reproduces %s',
    (_name, record) => {
      expectGolden(recorded, replayable(record));
    },
  );

  it.each(records.map((record) => [recordName(record), record] as const))(
    'reproduces %s with the state round-tripped through JSON',
    (_name, record) => {
      expectGolden(roundTripping(recorded), replayable(record));
    },
  );

  it.skipIf(pokerPorted).each(records.map((record) => [recordName(record), record] as const))(
    'stops %s only where Memory Poker opens, while that stage is not ported',
    (_name, record) => {
      expect(() => {
        expectGolden(recorded, { ...record, steps: record.steps.slice(0, pokerStep(record) + 1) });
      }).toThrow('not ported: memory-hands');
    },
  );

  it('does not reproduce a record from another seed', () => {
    const record = replayable(defined(records[2]));
    expect(() => {
      expectGolden(recorded, { ...record, seed: record.seed + 1 });
    }).toThrow();
  });

  it('continues from a state restored midway and refuses a wrong move with the state unchanged', () => {
    const record = defined(records[2]);
    const voting = record.steps.findIndex(
      (step, index) =>
        index > 20 &&
        step.input.kind === 'act' &&
        step.accepted === true &&
        (step.input.action as { type?: unknown }).type === 'vote',
    );
    expect(voting).toBeGreaterThan(0);
    const live = stateAt(engine, record, voting - 1) as EitherState;
    const restored = JSON.parse(JSON.stringify(live)) as EitherState;
    const before = JSON.stringify(restored);
    const move = defined(record.steps[voting]);
    const input = move.input.kind === 'act' ? move.input : null;
    if (!input) throw new Error('the recorded vote is not an act');
    const vote = input.action as EitherAction;

    const wrong = engine.act(restored, 0, { type: 'vote', choice: 2 }, move.now);
    expect(isRejection(wrong) && wrong.reason).toBe(
      '이번 투표에서 표시된 선택지 중 하나를 골라 주세요.',
    );
    const unknown = engine.act(restored, 0, { type: 'golden-probe' }, move.now);
    expect(isRejection(unknown) && unknown.reason).toBe(
      '이번 투표에서 표시된 선택지 중 하나를 골라 주세요.',
    );
    const stranger = engine.act(restored, 9, vote, move.now);
    expect(isRejection(stranger) && stranger.reason).toBe(UNAVAILABLE);
    expect(JSON.stringify(restored)).toBe(before);

    const next = engine.act(restored, input.seat, vote, move.now);
    const direct = engine.act(live, input.seat, vote, move.now);
    if (isRejection(next) || isRejection(direct)) throw new Error('the recorded vote was refused');
    expect(JSON.stringify(next.state)).toBe(JSON.stringify(direct.state));
    expect(JSON.parse(JSON.stringify(engine.view(next.state, 0)))).toEqual(move.views['0']);
    const again = engine.act(next.state, input.seat, vote, move.now);
    expect(isRejection(again) && again.reason).toBe('이번 선택을 이미 제출했어요.');
  });

  it('gives the room no result before the match ends', () => {
    const record = defined(records[0]);
    expect(engine.result(stateAt(engine, record, 0) as EitherState)).toBeNull();
  });
});

describe('branch-choice extra duel', () => {
  // No golden record reaches choice 3-3 with two challengers, the one stage that seats only some of the table.
  it('seats only the challengers and settles the duel on the right seats', () => {
    const seats = ['하나', '둘', '셋'].map((name) => ({ name, bot: false }));
    let now = 1000;
    let step = engine.create({}, 11, seats, now);
    let state = step.state;
    const act = (seat: number, action: EitherAction): true | string => {
      const outcome = engine.act(state, seat, action, now);
      if (isRejection(outcome)) return outcome.reason;
      state = outcome.state;
      step = outcome;
      return true;
    };
    const wait = () => {
      now = step.deadline ?? now + 1000;
      step = engine.advance(state, now);
      state = step.state;
    };
    const solve = (phase: string) => {
      for (let guard = 0; guard < 200 && state.phase === phase; guard += 1) {
        const rect = state.child?.state as { phase: string; answer: number } | undefined;
        const local = state.child?.members ?? [];
        const buzzed =
          rect?.phase === 'race' &&
          local.some(
            (seat) =>
              act(seat, { type: 'buzz' }) === true &&
              act(seat, {
                type: 'say',
                value: (state.child?.state as { answer: number }).answer,
              }) === true,
          );
        if (!buzzed) wait();
      }
    };

    for (const seat of [0, 1, 2]) expect(act(seat, { type: 'vote', choice: 0 })).toBe(true);
    expect(state.phase).toBe('cubes');
    for (const seat of [0, 1])
      expect(act(seat, { type: 'count', value: state.cubes?.answer })).toBe(true);
    for (const seat of [0, 1, 2]) expect(act(seat, { type: 'vote', choice: 1 })).toBe(true);
    solve('rectangles');
    expect(state.phase).toBe('vote');
    expect(state.ballot).toBe(2);
    expect(state.players.every((row) => row.solo)).toBe(true);
    const points = state.players.map((row) => row.points);

    expect(act(1, { type: 'vote', choice: 1 })).toBe(true);
    expect(act(0, { type: 'vote', choice: 0 })).toBe(true);
    expect(act(2, { type: 'vote', choice: 0 })).toBe(true);
    expect(state.phase).toBe('duel');
    expect(state.child?.members).toEqual([0, 2]);
    expect(String(engine.view(state, 1).title)).toMatch(/^양자택일 · 선택 3-3 추가 대결 · /);
    expect(engine.view(state, 1).entry).toBeUndefined();
    expect(isRejection(engine.act(state, 1, { type: 'buzz' }, now))).toBe(true);

    for (let guard = 0; guard < 200 && state.phase === 'duel'; guard += 1) {
      const rect = state.child?.state as { phase: string; answer: number };
      if (rect.phase === 'race' && act(2, { type: 'buzz' }) === true) {
        expect(
          act(2, { type: 'say', value: (state.child?.state as { answer: number }).answer }),
        ).toBe(true);
      } else wait();
    }
    expect(state.phase).toBe('vote');
    expect(state.ballot).toBe(3);
    expect(state.awards).toEqual({ p2: 3 });
    expect(state.players.map((row) => row.points)).toEqual([
      defined(points[0]) - 3,
      defined(points[1]) - 1,
      defined(points[2]),
    ]);
  });
});
