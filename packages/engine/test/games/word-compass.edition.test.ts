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

// The original never reaches 95%, so its hints run to the automatic clue; the expanded one scores the first five
// neighbors at 96%, so its hints end in the guess stage at once and every answer may be dealt (five words at 95%,
// GAMES-22).
const original = edition(ORIGINAL, (hint, column) => (hint * 13 + column * 7) % 150);
const expanded = edition(EXPANDED, (hint, column) => {
  const after =
    (hint - VOCABULARY.indexOf(EXPANDED[column] ?? '') + VOCABULARY.length) % VOCABULARY.length;
  return after >= 1 && after <= 5 ? 192 : (hint * 5 + column * 11 + 3) % 150;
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

  it('counts the words that start guessing in the steps of the edition', () => {
    const deal = (id: string, fifth: number) => {
      const words = VOCABULARY.slice(0, 6);
      const cells = Uint16Array.of(1000, 990, 980, 970, 960, fifth);
      const answers = { [words[0] ?? '']: { nearest: [0, 1, 2, 3, 4, 5] } };
      setWordData(wordDataFrom({ words, answers }, cells, 10), id);
      return dealableAnswers(id).length;
    };
    expect([deal('steps-at', 950), deal('steps-under', 949)]).toEqual([1, 0]);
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
