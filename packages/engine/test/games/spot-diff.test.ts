import { describe, expect, it } from 'vitest';
import engine, { ENGINE_VERSION, type SpotState } from '../../src/games/spot-diff.ts';
import { GAME_LEVEL_IDS, levelValues, type GameLevel } from '../../src/levels.ts';
import { spotInWindow } from '../../src/games/shared/spot-scenes.ts';
import { isRejection, type Millis, type SeatInfo } from '../../src/types.ts';
import { expectGolden } from '../golden.ts';
import {
  asRecorded,
  defined,
  goldenRecords,
  recordName,
  roundTripping,
  stateAt,
} from './replay.ts';

const records = goldenRecords('spot-diff');

interface Seen {
  phase: string;
  groups: { controls: { action?: { type: string } }[] }[];
}

const marking = (view: Seen) =>
  view.groups.some((group) => group.controls.some((control) => control.action?.type === 'lock'));

describe('spot-diff golden records', () => {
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

  it.each([
    [
      'a mark while the table is still shown',
      (view: Seen) => view.phase === 'observe',
      { type: 'mark', x: 0, y: 0 },
      '그림을 살펴보는 단계가 끝나면 위치를 표시할 수 있어요.',
    ],
    [
      'an unknown move while marking',
      marking,
      { type: 'golden-probe' },
      '지금은 이 행동을 할 수 없어요. 내 차례와 화면에 표시된 선택지를 확인해 주세요.',
    ],
  ] as const)(
    'refuses %s midway with the legacy reason, the state unchanged',
    (_name, when, move, reason) => {
      const record = defined(records[0]);
      const middle = record.steps.findIndex(
        (step, index) => index >= record.steps.length / 3 && when(step.views['0'] as Seen),
      );
      expect(middle).toBeGreaterThan(0);
      const state = JSON.parse(
        JSON.stringify(stateAt(asRecorded(engine), record, middle)),
      ) as Parameters<typeof engine.act>[0];
      const before = JSON.stringify(state);
      const refused = engine.act(state, 0, move, defined(record.steps[middle]).now);
      expect(isRejection(refused) && refused.reason).toBe(reason);
      expect(JSON.stringify(state)).toBe(before);
    },
  );

  it('gives the room its result by seat index', () => {
    const record = defined(records[2]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as Parameters<
      typeof engine.result
    >[0];
    const legacy = defined(record.steps.at(-1)).result as {
      scores: Record<string, number>;
      messages: Record<string, string>;
    };
    expect(engine.result(state)).toEqual({
      scores: ['p0', 'p1', 'p2'].map((id) => legacy.scores[id]),
      messages: ['p0', 'p1', 'p2'].map((id) => legacy.messages[id]),
    });
  });
});

// T213: the marks, the steps' times and what the view gives.
const humans: SeatInfo[] = [
  { name: 'seat0', bot: false },
  { name: 'seat1', bot: false },
];
const start = (level: GameLevel, seed = 3, seats: SeatInfo[] = humans) => {
  const made = engine.create({ difficulty: level }, seed, seats, 0);
  return { state: made.state, deadline: made.deadline };
};
type Stepped = ReturnType<typeof start>;
const act = (at: Stepped, seat: number, move: unknown, now: Millis): Stepped => {
  const outcome = engine.act(at.state, seat, move, now);
  if (isRejection(outcome)) throw new Error(outcome.reason);
  return { state: outcome.state, deadline: outcome.deadline };
};
const wake = (at: Stepped): Stepped => {
  const now = defined(at.deadline ?? undefined);
  const next = engine.advance(at.state, now);
  return { state: next.state, deadline: next.deadline };
};
/** Both human seats are ready: the blank begins, then the marking at the next wake. */
const toMarking = (at: Stepped, now: Millis = 0): Stepped => {
  let next = act(act(at, 0, { type: 'ready' }, now), 1, { type: 'ready' }, now);
  next = wake(next);
  return next;
};
const centre = (box: readonly number[]) => ({
  x: Math.round(defined(box[0]) + defined(box[2]) / 2),
  y: Math.round(defined(box[1]) + defined(box[3]) / 2),
});
const viewOf = (at: Stepped, seat: number | 'spectator' = 0) =>
  engine.view(at.state, seat) as {
    phase: string;
    spot: {
      window: SpotState['window'];
      states: number[] | null;
      marks: { x: number; y: number }[];
      limit: number;
      changes: number;
      places?: number[][];
      hits?: boolean[];
    };
  };

describe('spot-diff steps', () => {
  it('holds the step values of GAMES-10', () => {
    const column = (key: string) =>
      GAME_LEVEL_IDS.map((level) => levelValues('spot-diff', level)[key]);
    expect(column('window')).toEqual(['3×2', '3×3', '4×3', '4×4', '4×4']);
    expect(column('changes')).toEqual([3, 4, 5, 5, 5]);
    expect(column('marks')).toEqual([5, 6, 6, 6, 5]);
    expect(column('look')).toEqual([60, 90, 120, 150, 180]);
    // The spare marks only fall, so a higher step is never easier.
    const spare = GAME_LEVEL_IDS.map(
      (level) =>
        (levelValues('spot-diff', level).marks as number) -
        (levelValues('spot-diff', level).changes as number),
    );
    expect(spare).toEqual([2, 2, 1, 1, 0]);
    expect(ENGINE_VERSION).toBeGreaterThan(1);
  });

  it.each(GAME_LEVEL_IDS.map((level) => [level] as const))(
    'lasts the step’s look, 10 s of blank and 2 minutes of marking, step %s',
    (level) => {
      const look = (levelValues('spot-diff', level).look as number) * 1000;
      const first = start(level);
      expect(first.deadline).toBe(look);
      const blank = act(act(first, 0, { type: 'ready' }, 1000), 1, { type: 'ready' }, 1000);
      expect(blank.state.phase).toBe('curtain');
      expect(blank.deadline).toBe(1000 + 10_000);
      const marking = wake(blank);
      expect(marking.state.phase).toBe('mark');
      expect(marking.deadline).toBe(11_000 + 120_000);
    },
  );

  it('gives the tie-break look two thirds of the step’s, 120 s at step 5', () => {
    let at = start('5');
    // Both seats mark nothing in three scenes, so they tie on the elimination line and replay.
    for (let scene = 0; scene < 3; scene += 1) {
      const now = defined(at.deadline ?? undefined);
      at = toMarking(at, now);
      at = act(act(at, 0, { type: 'lock' }, now + 20_000), 1, { type: 'lock' }, now + 20_000);
      expect(at.state.phase).toBe('review');
      const review = defined(at.deadline ?? undefined);
      at = wake(at);
      if (scene < 2) expect(defined(at.state.dueAt) - review).toBe(180_000);
      else {
        expect(at.state.round).toBe(4);
        expect(at.state.tieSeats).toEqual(['p0', 'p1']);
        expect(defined(at.state.dueAt) - review).toBe(120_000);
      }
    }
  });
});

describe('spot-diff marks', () => {
  const marking = (level: GameLevel, seed = 3) => {
    return toMarking(start(level, seed), 0);
  };

  it('adds an X up to the step’s marks and refuses beyond that with the count', () => {
    for (const level of GAME_LEVEL_IDS) {
      let at = marking(level);
      const limit = levelValues('spot-diff', level).marks as number;
      const { window } = at.state;
      const point = { x: window.col * 250 + 10, y: window.row * 250 + 10 };
      for (let count = 0; count < limit; count += 1) {
        at = act(at, 0, { type: 'mark', x: point.x + count, y: point.y }, 1);
        expect(viewOf(at).spot.marks).toHaveLength(count + 1);
      }
      const refused = engine.act(at.state, 0, { type: 'mark', ...point }, 1);
      expect(isRejection(refused) && refused.reason).toContain(String(limit));
      expect(viewOf(at).spot.limit).toBe(limit);
    }
  });

  it('removes one X by its place and refuses a place with no X', () => {
    let at = marking('3');
    const { window } = at.state;
    const base = { x: window.col * 250 + 10, y: window.row * 250 + 10 };
    for (const step of [0, 20, 40])
      at = act(at, 0, { type: 'mark', x: base.x + step, y: base.y }, 1);
    at = act(at, 0, { type: 'unmark', index: 1 }, 1);
    expect(viewOf(at).spot.marks).toEqual([
      { x: base.x, y: base.y },
      { x: base.x + 40, y: base.y },
    ]);
    const missing = engine.act(at.state, 0, { type: 'unmark', index: 2 }, 1);
    expect(isRejection(missing)).toBe(true);
    // The other seat's marks are its own.
    expect(viewOf(at, 1).spot.marks).toEqual([]);
  });

  it('refuses a mark outside the shown part, a mark before the marking and a mark after the lock', () => {
    const early = start('1');
    expect(isRejection(engine.act(early.state, 0, { type: 'mark', x: 10, y: 10 }, 1))).toBe(true);
    let at = marking('1');
    const { window } = at.state;
    for (let x = 0; x < 1000; x += 125) {
      for (let y = 0; y < 1000; y += 125) {
        const outcome = engine.act(at.state, 0, { type: 'mark', x, y }, 1);
        expect(!isRejection(outcome), `${String(x)},${String(y)}`).toBe(
          spotInWindow(window, { x, y }),
        );
      }
    }
    expect(isRejection(engine.act(at.state, 0, { type: 'mark', x: 1000, y: 0 }, 1))).toBe(true);
    at = act(at, 0, { type: 'lock' }, 1);
    expect(isRejection(engine.act(at.state, 0, { type: 'mark', x: 300, y: 300 }, 1))).toBe(true);
  });

  it('scores a mark on a change and the review shows the places', () => {
    let at = marking('3');
    const first = defined(at.state.changes[0]);
    const second = defined(at.state.changes[1]);
    const { window } = at.state;
    at = act(at, 0, { type: 'mark', ...centre(first.box) }, 1);
    at = act(at, 0, { type: 'mark', ...centre(first.box) }, 1);
    at = act(at, 0, { type: 'mark', ...centre(second.box) }, 1);
    at = act(at, 0, { type: 'mark', x: window.col * 250, y: window.row * 250 }, 1);
    at = act(act(at, 0, { type: 'lock' }, 2), 1, { type: 'lock' }, 2);
    expect(at.state.phase).toBe('review');
    expect(at.state.seats[0]?.score).toBe(2);
    expect(viewOf(at).spot.places).toHaveLength(5);
    expect(viewOf(at).spot.hits).toEqual([true, false, true, false]);
  });
});

describe('spot-diff view', () => {
  it('gives the states of the picture on screen only, none in the blank, and places only at the review', () => {
    let at = start('4');
    const { before, after } = at.state;
    const look = viewOf(at);
    expect(look.spot.states).toEqual(before);
    expect(look.spot.places).toBeUndefined();
    expect(look.spot.hits).toBeUndefined();
    expect(look.spot.states).toHaveLength(16);
    expect(look.spot.changes).toBe(5);
    expect(look.spot.limit).toBe(6);
    at = act(act(at, 0, { type: 'ready' }, 0), 1, { type: 'ready' }, 0);
    expect(viewOf(at).phase).toBe('curtain');
    expect(viewOf(at).spot.states).toBeNull();
    expect(JSON.stringify(engine.view(at.state, 0))).not.toContain('"places"');
    at = wake(at);
    expect(viewOf(at).spot.states).toEqual(after);
    expect(viewOf(at, 'spectator').spot.places).toBeUndefined();
    at = act(act(at, 0, { type: 'lock' }, 1), 1, { type: 'lock' }, 1);
    expect(viewOf(at).spot.states).toEqual(after);
    expect(viewOf(at).spot.places).toEqual(at.state.changes.map((change) => [...change.box]));
  });
});

describe('spot-diff computer seats', () => {
  const botMarks = (level: GameLevel, seed: number, bot: SeatInfo['botDifficulty'] = 'normal') => {
    let at = start(level, seed, [
      { name: 'seat0', bot: false },
      { name: 'seat1', bot: true, botDifficulty: bot },
    ]);
    at = act(at, 0, { type: 'ready' }, 0);
    for (let guard = 0; guard < 20 && !at.state.seats[1]?.locked; guard += 1) at = wake(at);
    const game = at.state;
    const marks = defined(game.seats[1]).marks;
    const found = game.changes.filter((change) =>
      marks.some((mark) => mark.x === centre(change.box).x && mark.y === centre(change.box).y),
    );
    return { game, marks, found: found.length };
  };

  it('finds about as many places as normal was tuned to at step 3, and keeps its marks in the shown part', () => {
    let total = 0;
    const seeds = 400;
    for (let seed = 1; seed <= seeds; seed += 1) {
      const { game, marks, found } = botMarks('3', seed);
      total += found;
      expect(marks).toHaveLength(levelValues('spot-diff', '3').marks as number);
      for (const mark of marks) expect(spotInWindow(game.window, mark)).toBe(true);
    }
    // 5 changes at 67% before the kind scales it, as T223 tuned normal against the reference player.
    expect(total / seeds).toBeGreaterThan(3);
    expect(total / seeds).toBeLessThan(3.6);
  });

  it('finds fewer places of the harder kinds and finds more with a higher level', () => {
    const mean = (level: GameLevel, bot: SeatInfo['botDifficulty']) => {
      let total = 0;
      for (let seed = 1; seed <= 200; seed += 1) total += botMarks(level, seed, bot).found;
      return total / 200;
    };
    expect(mean('3', 'beginner')).toBeLessThan(mean('3', 'normal'));
    expect(mean('3', 'normal')).toBeLessThan(mean('3', 'expert'));
    // The harder kinds of step 5 are found less often than the step-3 mix at the same level.
    expect(mean('5', 'normal')).toBeLessThan(mean('3', 'normal'));
  });

  it('plays a table of computer seats to a result at every level and step', () => {
    for (const level of GAME_LEVEL_IDS) {
      for (const bot of ['beginner', 'expert'] as const) {
        let at = start(level, 11, [
          { name: 'a', bot: true, botDifficulty: bot },
          { name: 'b', bot: true, botDifficulty: bot },
        ]);
        for (let guard = 0; guard < 400 && at.deadline !== null; guard += 1) at = wake(at);
        expect(at.state.phase).toBe('finished');
      }
    }
  });
});
