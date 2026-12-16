import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import engine, {
  hasWordEdition,
  LEGACY_WORD_EDITION,
  setWordData,
  type WordCompassState,
  type WordData,
} from '../../src/games/word-compass.ts';
import {
  dealableAnswers,
  scoreGap,
  similarity,
  thresholdCell,
  wordDataFrom,
} from '../../src/games/word-compass/words.ts';
import { isRejection } from '../../src/types.ts';

// Two small editions over the same words: matches pin the edition they were dealt with (GAMES-22, ARCH-7), so
// interleaving them, or restoring a snapshot, never lets one edition's scores, answers or neighbors reach the other.

const VOCABULARY = Array.from({ length: 40 }, (_, index) =>
  String.fromCodePoint(0xac00 + index * 3),
);
const ORIGINAL = VOCABULARY;
const EXPANDED = VOCABULARY.slice(0, 36).reverse();
const EXPANDED_ID = 'test-expanded';

function edition(
  answers: readonly string[],
  byte: (hint: number, column: number) => number,
): WordData {
  return {
    words: VOCABULARY,
    answers: Object.fromEntries(
      answers.map((word) => {
        const at = VOCABULARY.indexOf(word);
        return [
          word,
          { nearest: Array.from({ length: 14 }, (_, step) => (at + step + 1) % VOCABULARY.length) },
        ];
      }),
    ),
    byte,
  };
}

// The original never reaches 95%, so its hints run to the automatic clue; the expanded one scores the first ten
// neighbors at 96%, so its hints end in the guess stage at once and every answer may be dealt (ten hints above 95.0,
// GAMES-22).
const original = edition(ORIGINAL, (hint, column) => (hint * 13 + column * 7) % 150);
const expanded = edition(EXPANDED, (hint, column) => {
  const after =
    (hint - VOCABULARY.indexOf(EXPANDED[column] ?? '') + VOCABULARY.length) % VOCABULARY.length;
  return after >= 1 && after <= 10 ? 192 : (hint * 5 + column * 11 + 3) % 150;
});

const seats = [0, 1, 2].map((index) => ({ name: `bot${String(index)}`, bot: true }));
const roundTrip = (state: WordCompassState) =>
  JSON.parse(JSON.stringify(state)) as WordCompassState;

interface Run {
  state: WordCompassState;
  deadline: number | null;
  now: number;
  automatic: boolean;
  closed: boolean;
  trace: string[];
}

function start(editionId: string | undefined): Run {
  const created = engine.create(editionId ? { edition: editionId } : {}, 11, seats, 0);
  return {
    state: created.state,
    deadline: created.deadline,
    now: 0,
    automatic: false,
    closed: false,
    trace: [],
  };
}

/** One timer step; the state goes through JSON like a restored room. */
function tick(run: Run): boolean {
  if (run.deadline === null) return false;
  const next = engine.advance(roundTrip(run.state), run.deadline);
  run.state = next.state;
  run.now = run.deadline;
  run.deadline = next.deadline;
  run.automatic ||= run.state.hints.some((hint) => hint.automatic);
  run.closed ||= run.state.hints.some((hint) => hint.score >= 95);
  run.trace.push(JSON.stringify(engine.view(run.state, 'spectator')));
  return true;
}

const finish = (run: Run): Run => {
  for (let steps = 0; tick(run); steps++)
    if (steps > 5000) throw new Error('the match did not end');
  return run;
};

beforeAll(() => {
  setWordData(original);
  setWordData(expanded, EXPANDED_ID);
});
afterAll(() => {
  expect(hasWordEdition(EXPANDED_ID)).toBe(true);
});

describe('word-compass score steps', () => {
  const table = { words: ['가', '나', '다', '라'], answers: { 라: { nearest: [3, 2, 1, 0] } } };

  it('reads tenths beside half points, exactly', () => {
    setWordData(wordDataFrom(table, Uint16Array.of(949, 950, 951, 1000), 10), 'steps-tenths');
    setWordData(wordDataFrom(table, Uint8Array.of(189, 190, 191, 200)), 'steps-halves');
    const read = (edition: string) =>
      table.words.map((hint) => similarity({ edition }, '라', hint));
    expect(read('steps-tenths')).toEqual([94.9, 95, 95.1, 100]);
    expect(read('steps-halves')).toEqual([94.5, 95, 95.5, 100]);
  });

  it('keeps the threshold an integer cell of the table, two steps a point when the table names none', () => {
    expect(thresholdCell({ steps: 10 })).toBe(950);
    expect(thresholdCell({ steps: 2 })).toBe(190);
    expect(thresholdCell({})).toBe(190);
  });

  it('deals an answer with ten hints above 95.0, not counting the answer, a word containing it or an exact 95.0', () => {
    const nine = VOCABULARY.slice(1, 10);
    const deal = (id: string, ...rest: (readonly [word: string, cell: number])[]) => {
      const words = ['고무', ...nine, ...rest.map(([word]) => word)];
      const cells = [1000, ...nine.map(() => 960), ...rest.map(([, cell]) => cell)];
      const nearest = words
        .map((_, index) => index)
        .sort((a, b) => (cells[b] ?? 0) - (cells[a] ?? 0));
      const table = { words, answers: { 고무: { nearest } } };
      setWordData(wordDataFrom(table, Uint16Array.from(cells), 10), id);
      return dealableAnswers(id);
    };
    expect(deal('deal-above', ['타이어', 951])).toEqual(['고무']);
    expect(deal('deal-at', ['타이어', 950])).toEqual([]);
    expect(deal('deal-containing', ['고무나무', 990], ['생고무', 980])).toEqual([]);
    expect(deal('deal-past-containing', ['고무나무', 990], ['타이어', 951])).toEqual(['고무']);
  });
});

describe('word-compass on a tenths edition', () => {
  // For every answer: ten neighbors at 96.1–97.0, the eleventh at 94.9, the twelfth at exactly 95.0, itself at 100.
  const TENTHS_ID = 'test-tenths';
  const size = VOCABULARY.length;
  const steps = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 11];
  const cell = (after: number) =>
    after === 0
      ? 1000
      : after <= 10
        ? 971 - after
        : after === 11
          ? 949
          : after === 12
            ? 950
            : after;
  const word = (index: number) => VOCABULARY[index % size] ?? '';
  const at = (secret: string, after: number) => word(VOCABULARY.indexOf(secret) + after);

  beforeAll(() => {
    const scores = Uint16Array.from({ length: size * size }, (_, index) =>
      cell((Math.floor(index / size) - (index % size) + size) % size),
    );
    const answers = Object.fromEntries(
      VOCABULARY.map((answer, index) => [
        answer,
        { nearest: steps.map((after) => (index + after) % size) },
      ]),
    );
    setWordData(wordDataFrom({ words: VOCABULARY, answers }, scores, 10), TENTHS_ID);
  });

  const act = (state: WordCompassState, seat: number, action: object, now: number) => {
    const next = engine.act(state, seat, action as Parameters<typeof engine.act>[2], now);
    if (isRejection(next)) throw new Error(next.reason);
    return next;
  };

  /** A match whose first presenter is seat 0, at its first hint, after it looked up `looked` in the practice. */
  function presenting(looked: readonly number[]) {
    const table = [
      { name: 'one', bot: false },
      { name: 'two', bot: false },
      { name: 'computer', bot: true, botDifficulty: 'hard' as const },
    ];
    let seed = 1;
    let step = engine.create({ edition: TENTHS_ID }, seed, table, 0);
    while (step.state.order[0] !== 'p0')
      step = engine.create({ edition: TENTHS_ID }, (seed += 1), table, 0);
    const secret = step.state.envelopes[0]?.[0] ?? '';
    for (const after of looked)
      step = act(step.state, 0, { type: 'practice', answer: secret, hint: at(secret, after) }, 1);
    const practice = step.state.seats[0]?.practice?.map((row) => row.score);
    const shown = engine
      .view(step.state, 0)
      .boards.find(({ style }) => style === 'word-practice')
      ?.cells.map((entry) => entry.detail);
    for (const seat of [0, 1]) step = act(step.state, seat, { type: 'practice-done' }, 2);
    for (const seat of [0, 1]) step = act(step.state, seat, { type: 'envelope', index: seat }, 3);
    while (step.state.phase === 'envelopes')
      step = engine.advance(step.state, step.deadline ?? Infinity);
    step = act(step.state, 0, { type: 'choose', value: secret }, 4000);
    const other = step.state.envelopes[1]?.[0];
    step = act(step.state, 1, { type: 'choose', value: other }, 4000);
    while (step.state.phase === 'choose')
      step = engine.advance(step.state, step.deadline ?? Infinity);
    expect(step.state).toMatchObject({ phase: 'hints', speaker: 'p0', secret });
    return { step, secret, practice, shown };
  }

  it('scores a pair the same in the practice, as a hint, as the automatic clue and for a computer', () => {
    const { step, secret, practice, shown } = presenting([11, 12, 1]);
    expect(practice).toEqual([94.9, 95, 97]);
    for (const detail of ['94.9%', '95.0%', '97.0%']) expect(shown).toContain(detail);
    const now = 5000;

    // 94.9 is not a transition: the presenter goes on, and the time running out shows the closest word.
    const under = act(step.state, 0, { type: 'hint', value: at(secret, 11) }, now + 1);
    expect(under.state.phase).toBe('hints');
    const timedOut = engine.advance(under.state, under.state.dueAt ?? Infinity);
    expect(timedOut.state.phase).toBe('guesses');
    expect(timedOut.state.hints.map(({ score, automatic }) => [score, automatic])).toEqual([
      [94.9, false],
      [97, true],
    ]);

    // 95.0 starts the guessing at once.
    const exact = act(under.state, 0, { type: 'hint', value: at(secret, 12) }, now + 2);
    expect(exact.state.phase).toBe('guesses');
    expect(exact.state.hints.map(({ score }) => score)).toEqual([94.9, 95]);
    const details = engine
      .view(exact.state, 'spectator')
      .boards.flatMap((board) => board.cells.map((entry) => entry.detail));
    expect(details).toEqual(expect.arrayContaining(['94.9%', '95.0%']));

    // Read in tenths only the secret fits both scores, and a hard computer takes the best fit.
    const guessed = engine.advance(exact.state, exact.deadline ?? Infinity);
    expect(guessed.state.guesses.p2).toEqual([secret]);
  });

  it('reads 100 for the exact word only', () => {
    const game = { edition: TENTHS_ID };
    for (const secret of VOCABULARY)
      expect(VOCABULARY.filter((hint) => similarity(game, secret, hint) === 100)).toEqual([secret]);
  });

  it('measures a score gap in whole cells, where a difference of percentages would not be exact', () => {
    const game = { edition: TENTHS_ID };
    const [secret, hint] = [word(0), word(11)];
    expect(Math.abs(95.1 - similarity(game, secret, hint))).not.toBe(0.2);
    expect(scoreGap(game, secret, hint, 95.1)).toBe(2);
  });
});

describe('word-compass score editions', () => {
  it('pins the edition at the deal and defaults to the original', () => {
    expect(start(undefined).state.edition).toBe(LEGACY_WORD_EDITION);
    expect(start(EXPANDED_ID).state.edition).toBe(EXPANDED_ID);
    expect(
      start(EXPANDED_ID)
        .state.envelopes.flat()
        .every((word) => EXPANDED.includes(word)),
    ).toBe(true);
  });

  it('refuses an edition that is not loaded instead of dealing from another', () => {
    expect(() => engine.create({ edition: 'missing' }, 11, seats, 0)).toThrow(
      /missing is not loaded/,
    );
  });

  it('keeps each of two interleaved matches on its own scores, words, neighbors and transitions, restored every step', () => {
    const soloOriginal = finish(start(undefined));
    const soloExpanded = finish(start(EXPANDED_ID));
    // The two editions really play differently: another deal, other hint scores, the guess stage reached sooner.
    expect(soloOriginal.state.envelopes).not.toEqual(soloExpanded.state.envelopes);
    expect(soloOriginal.trace).not.toEqual(soloExpanded.trace);
    // The original runs out its hints into the automatic clue; the expanded one's first neighbor ends them at 95%.
    expect([soloOriginal.automatic, soloOriginal.closed]).toEqual([true, false]);
    expect(soloExpanded.closed).toBe(true);
    expect(soloOriginal.state.history.some((reveal) => reveal.rows.length)).toBe(true);

    const a = start(undefined);
    const b = start(EXPANDED_ID);
    let live = true;
    while (live) {
      const first = tick(a);
      const second = tick(b);
      live = first || second;
    }
    expect(a.trace).toEqual(soloOriginal.trace);
    expect(b.trace).toEqual(soloExpanded.trace);
    expect(JSON.stringify(a.state)).toBe(JSON.stringify(soloOriginal.state));
    expect(JSON.stringify(b.state)).toBe(JSON.stringify(soloExpanded.state));
  });

  it('shows the scores of the match own edition for the same word pair', () => {
    const pair = [VOCABULARY[3] ?? '', VOCABULARY[4] ?? ''] as const;
    const scoreOf = (data: WordData, secret: string, hint: string) =>
      data.byte(VOCABULARY.indexOf(hint), Object.keys(data.answers).indexOf(secret)) / 2;
    expect(scoreOf(original, ...pair)).not.toBe(scoreOf(expanded, ...pair));
    for (const [id, data] of [
      [undefined, original],
      [EXPANDED_ID, expanded],
    ] as const) {
      const practice = engine.create(
        id ? { edition: id } : {},
        11,
        [{ name: 'player', bot: false }, ...seats],
        0,
      );
      const [answer, hint] = pair;
      const lookup = engine.act(
        roundTrip(practice.state),
        0,
        { type: 'practice', answer, hint },
        1,
      );
      if (isRejection(lookup)) throw new Error(lookup.reason);
      const practiceScore = scoreOf(data, ...pair);
      expect(lookup.state.seats[0]?.practice).toEqual([{ answer, hint, score: practiceScore }]);
      const restored = roundTrip(lookup.state);
      const records = (viewer: number | 'spectator') =>
        engine.view(restored, viewer).boards.find(({ style }) => style === 'word-practice');
      expect(records(0)?.cells).toContainEqual(
        expect.objectContaining({
          text: `${answer} → ${hint}`,
          detail: `${practiceScore.toFixed(1)}%`,
        }),
      );
      expect(records(1)).toBeUndefined();
      expect(records('spectator')).toBeUndefined();

      const run = finish(start(id));
      const scored = run.state.history.length > 0 || run.state.hints.length > 0;
      expect(scored).toBe(true);
      for (const hint of run.state.hints) {
        expect(hint.score).toBe(scoreOf(data, run.state.secret ?? '', hint.word));
      }
    }
  });

  it('restores a version-4 game without an edition onto the original table, whatever else is loaded', () => {
    const reference = finish(start(undefined));
    const live = start(undefined);
    while (live.state.phase !== 'hints') tick(live);
    tick(live);
    expect(live.state.hints.length + live.state.history.length).toBeGreaterThan(-1);
    const snapshot = JSON.parse(JSON.stringify(live.state)) as Partial<WordCompassState>;
    delete snapshot.edition;
    const restored: Run = {
      ...live,
      state: snapshot as WordCompassState,
      trace: [...live.trace],
    };
    finish(restored);
    expect(restored.trace).toEqual(reference.trace);
    // The dealt words and the scores shown before the snapshot are the same ones the match kept.
    expect(restored.state.envelopes).toEqual(reference.state.envelopes);
    expect(restored.state.history).toEqual(reference.state.history);
    expect(restored.state.edition).toBeUndefined();
  });

  it('refuses a restored match whose edition is not loaded', () => {
    const live = start(EXPANDED_ID);
    while (live.state.phase !== 'hints') tick(live);
    const orphan = { ...live.state, edition: 'gone' };
    expect(() => engine.advance(orphan, live.deadline ?? 0)).toThrow(/gone is not loaded/);
  });
});
