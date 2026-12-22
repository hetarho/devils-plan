/// <reference types="node" />
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import engine, {
  CURRENT_WORD_EDITION,
  dealableAnswers,
  LEGACY_WORD_EDITION,
  setWordData,
  wordDataFrom,
} from '../../src/games/word-compass.ts';
import { registerWordEdition, WORD_DATA_DIR } from '../../calibration/word-data.ts';
import { UNAVAILABLE } from '../../src/games/shared/match.ts';
import { BOT_LEVELS } from '../../src/bots.ts';
import { isRejection } from '../../src/types.ts';
import { expectGolden } from '../golden.ts';
import { SLOW_TIMEOUT } from '../timing.ts';
import {
  asRecorded,
  defined,
  goldenRecords,
  recordName,
  roundTripping,
  stateAt,
} from './replay.ts';

// The association data is the server's: apps/server/word-data, read by the shared calibration reader.

// Registering the current edition hashes all of its shards, about 4 s of CPU: past the 10 s hook default in a full
// suite.
beforeAll(() => {
  registerWordEdition();
  registerWordEdition(CURRENT_WORD_EDITION);
}, SLOW_TIMEOUT);

const records = goldenRecords('word-compass');
// The fixture holds each shape twice, first on the original table and then on the current edition (T272).
const editionOf = (record: (typeof records)[number]): string =>
  (record.options as { edition?: string }).edition ?? LEGACY_WORD_EDITION;
const named = records.map(
  (record) => [`${recordName(record)} on ${editionOf(record)}`, record] as const,
);
type State = Parameters<typeof engine.act>[0];

describe('word-compass practice', () => {
  const seats = [
    { name: 'first', bot: false },
    { name: 'second', bot: false },
    { name: 'computer', bot: true },
  ];
  const created = () => engine.create({}, 7, seats, 100);
  const done = { type: 'practice-done' };
  const lookup = { type: 'practice', answer: '냄비', hint: '주전자' };
  const play = (
    state: State,
    seat: number,
    action: Parameters<typeof engine.act>[2],
    now: number,
  ) => {
    const next = engine.act(state, seat, action, now);
    if (isRejection(next)) throw new Error(next.reason);
    return next;
  };

  it('gives one shared five-minute deadline before any envelopes are available', () => {
    const { state, deadline } = created();
    expect(state.phase).toBe('practice');
    expect(deadline).toBe(300100);
    expect(engine.view(state, 0)).toMatchObject({ dueAt: deadline });
    expect(engine.view(state, 0).groups?.flatMap((group) => group.controls)).toEqual([
      expect.objectContaining({ action: done }),
    ]);
    expect(engine.act(state, 0, { type: 'envelope', index: 0 }, 101)).toEqual({
      reason: UNAVAILABLE,
    });
    expect(engine.advance(state, 300099)).toMatchObject({ state: { phase: 'practice' }, deadline });
    expect(engine.act(state, 0, lookup, 300100)).toEqual({ reason: UNAVAILABLE });
    const next = engine.advance(state, 300100);
    expect(next.state).toMatchObject({ phase: 'envelopes', dueAt: 345100 });
    expect(next.deadline).toBeGreaterThan(300100);
    expect(next.deadline).toBeLessThan(345100);
  });

  it('keeps a completion through restore, then starts when the last human is done or leaves', () => {
    const { state, deadline } = created();
    const first = play(state, 0, lookup, 101);
    const marked = play(first.state, 0, done, 102);
    const restored = JSON.parse(JSON.stringify(marked.state)) as State;
    expect(restored.dueAt).toBe(deadline);
    expect(engine.view(restored, 0).entry).toBeUndefined();
    expect(engine.view(restored, 1).boards[0]?.cells[0]).toMatchObject({ caption: '연습 완료' });
    expect(engine.act(restored, 0, lookup, 103)).toEqual({ reason: UNAVAILABLE });
    expect(engine.act(restored, 0, done, 103)).toEqual({ reason: UNAVAILABLE });
    expect(engine.act(restored, 2, lookup, 103)).toEqual({ reason: UNAVAILABLE });
    expect(engine.leave(restored, 1, 103).state.phase).toBe('envelopes');
    const envelopePick = play(restored, 1, done, 104);
    expect(envelopePick.state.phase).toBe('envelopes');
    expect(envelopePick.state.dueAt).toBe(45104);
    expect(envelopePick.state.seats.every((seat) => !seat.practice)).toBe(true);
    expect(engine.act(envelopePick.state, 0, lookup, 105)).toEqual({ reason: UNAVAILABLE });
    let step = envelopePick;
    for (const seat of [0, 1, 2])
      step = play(step.state, seat, { type: 'envelope', index: seat }, 106);
    expect(step.state.phase).toBe('choose');
    expect(step.state.dueAt).toBe(1800106);
    for (const action of [lookup, { type: 'probe', value: '주전자' }]) {
      expect(engine.view(step.state, 0).entry).toBeUndefined();
      expect(engine.act(step.state, 0, action, 107)).toEqual({ reason: UNAVAILABLE });
    }
    for (const seat of [0, 1, 2])
      step = play(
        step.state,
        seat,
        { type: 'choose', value: step.state.envelopes[seat]?.[0] },
        108,
      );
    expect(step.state.phase).toBe('hints');
    expect(engine.act(step.state, 0, lookup, 109)).toEqual({ reason: UNAVAILABLE });
    for (let count = 0; count < 100 && step.state.round === 1; count++) {
      if (step.deadline === null) throw new Error('round ended without a next step');
      step = engine.advance(step.state, step.deadline);
    }
    expect(step.state).toMatchObject({ round: 2, phase: 'choose' });
    expect(engine.view(step.state, 0).entry).toBeUndefined();
    expect(engine.act(step.state, 0, lookup, (step.state.dueAt ?? 0) - 1)).toEqual({
      reason: UNAVAILABLE,
    });
  });

  it('validates both inputs without checking whether the answer was dealt', () => {
    const { state } = created();
    const dealt = state.envelopes.flat();
    const undealt = dealableAnswers(LEGACY_WORD_EDITION).find((answer) => !dealt.includes(answer));
    for (const answer of [dealt[0], undealt]) {
      const hint = answer === '주전자' ? '냄비' : '주전자';
      const checked = play(state, 0, { type: 'practice', answer, hint }, 101);
      const row = checked.state.seats[0]?.practice?.[0];
      expect(row).toMatchObject({ answer, hint });
      expect(typeof row?.score).toBe('number');
    }
    for (const [action, message] of [
      [{ ...lookup, answer: 'A' }, '정답 목록'],
      [{ ...lookup, hint: 'B' }, '한글 단어'],
      [{ ...lookup, hint: lookup.answer }, '다른 단어'],
      [{ ...lookup, hint: '가가가가가가' }, '유사도 데이터'],
    ] as const) {
      const step = engine.act(state, 0, action, 101);
      expect(isRejection(step) && step.reason).toContain(message);
    }
  });
});

describe('word-compass golden records', () => {
  it.each(named)('reproduces %s', (_name, record) => {
    expectGolden(asRecorded(engine), record);
  });

  it.each(named)('reproduces %s with the state round-tripped through JSON', (_name, record) => {
    expectGolden(roundTripping(asRecorded(engine)), record);
  });

  it('does not reproduce a record from another seed', () => {
    const record = defined(records[0]);
    expect(() => {
      expectGolden(asRecorded(engine), { ...record, seed: record.seed + 1 });
    }).toThrow();
  });

  it('continues from a state restored midway and refuses a wrong move with the state unchanged', () => {
    const record = defined(records[0]);
    // A step where the presenter is giving hints.
    const middle = record.steps.findIndex(
      (_, index) =>
        index > 0 && (stateAt(asRecorded(engine), record, index) as State).phase === 'hints',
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
    const speaker = Number(restored.speaker?.slice(1));
    const refused = engine.act(restored, speaker, { type: 'hint', value: 0 }, now);
    expect(isRejection(refused) && refused.reason).toBe('한글 단어 하나를 입력해 주세요.');
    const outsider = engine.act(restored, 9, { type: 'hint', value: '나무' }, now);
    expect(isRejection(outsider) && outsider.reason).toBe(UNAVAILABLE);
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('lets a seat with a piece write two answers and takes the piece', () => {
    const record = defined(records[0]);
    const guessing = record.steps.findIndex(
      (_, index) =>
        index > 0 &&
        (stateAt(asRecorded(engine), record, index) as State).phase === 'guesses' &&
        (stateAt(asRecorded(engine), record, index) as State).speaker !== 'p0',
    );
    expect(guessing).toBeGreaterThan(0);
    const live = stateAt(asRecorded(engine), record, guessing) as State;
    const now = defined(record.steps[guessing]).now;
    const poor = engine.act(live, 0, { type: 'use-piece' }, now);
    expect(isRejection(poor) && poor.reason).toBe('이 단어에 쓸 수 있는 피스가 없어요.');
    const funded = { ...live, pieces: { ...live.pieces, p0: 1 } };
    const wanted = engine.act(funded, 0, { type: 'use-piece' }, now);
    if (isRejection(wanted)) throw new Error(wanted.reason);
    const drafted = engine.act(wanted.state, 0, { type: 'draft-guess', value: '냄비' }, now);
    if (isRejection(drafted)) throw new Error(drafted.reason);
    // The first answer is the entry's own word; the label that names the field still holds it whole.
    expect(engine.view(drafted.state, 0).entry).toMatchObject({
      label: '두 번째 답 · 첫 번째 답 냄비',
      role: 'first-answer',
      word: '냄비',
      action: { type: 'extra-guess' },
    });
    const same = engine.act(drafted.state, 0, { type: 'extra-guess', value: '냄비' }, now);
    expect(isRejection(same) && same.reason).toBe(
      '두 번째 답은 첫 번째 답과 다른 단어로 써 주세요.',
    );
    const both = engine.act(drafted.state, 0, { type: 'extra-guess', value: '주전자' }, now);
    if (isRejection(both)) throw new Error(both.reason);
    expect(both.state.guesses.p0).toEqual(['냄비', '주전자']);
    // The only guesser answered, so the stage is scored at once and the piece is paid.
    expect(both.state.phase).toBe('scored');
    expect(both.state.pieces.p0).toBe(0);
  });

  it('shows the setter their own word and no other viewer', () => {
    const record = defined(records[0]);
    const guessing = record.steps.findIndex(
      (_, index) =>
        index > 0 && (stateAt(asRecorded(engine), record, index) as State).phase === 'guesses',
    );
    const live = stateAt(asRecorded(engine), record, guessing) as State;
    const secret = live.secret ?? '';
    expect(secret).not.toBe('');
    const setter = Number(live.speaker?.slice(1));
    // A whole cell text, since a shown hint may contain the word, as 다리미질 contains 다리미.
    const cell = `"${secret}"`;
    expect(JSON.stringify(engine.view(live, setter))).toContain(cell);
    const others = [...live.seats.keys(), 'spectator' as const].filter(
      (viewer) => viewer !== setter,
    );
    for (const viewer of others)
      expect(JSON.stringify(engine.view(live, viewer))).not.toContain(cell);
  });

  it('gives the room its result by seat index', () => {
    const record = defined(records[0]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as State;
    const legacy = defined(record.steps.at(-1)).result as { scores: Record<string, number> };
    const room = engine.result(state);
    if (!room) throw new Error('the finished match has no result');
    expect(room.scores).toEqual(state.seats.map((_, index) => legacy.scores[`p${String(index)}`]));
    expect(room.pieces.reduce((sum, won) => sum + won, 0)).toBe(4);
  });

  it('gives each seat its running points by seat index, as the seats on the table show them (PLAY-10)', () => {
    const record = defined(records[0]);
    const scored = record.steps.findIndex((_, index) =>
      (stateAt(asRecorded(engine), record, index) as State).seats.some((seat) => seat.points > 0),
    );
    expect(scored).toBeGreaterThan(0);
    const state = stateAt(asRecorded(engine), record, scored) as State;
    expect(engine.points(state)).toEqual(state.seats.map((seat) => seat.points));
    const shown = engine.view(state, 0).boards.find((board) => board.label === '자리');
    expect(shown?.cells.map((cell) => cell.detail)).toEqual(
      engine.points(state).map((points) => `${String(points)}점`),
    );
  });

  describe('envelope deal with a room history', () => {
    const seats = [0, 1, 2].map((index) => ({ name: `s${String(index)}`, bot: false }));
    const deal = (exclude?: string[], seed = 7) =>
      engine.create(exclude ? { exclude } : {}, seed, seats, 0).state;

    it('is reproducible, unique and clear of the excluded words', () => {
      const first = deal();
      expect(deal().envelopes).toEqual(first.envelopes);
      const barred = first.envelopes.flat();
      const next = deal(barred);
      expect(deal(barred).envelopes).toEqual(next.envelopes);
      const words = next.envelopes.flat();
      expect(next.envelopes.every((envelope) => new Set(envelope).size === 5)).toBe(true);
      expect(new Set(words).size).toBe(30);
      expect(words.some((word) => barred.includes(word))).toBe(false);
    });

    it('keeps the history and unclaimed envelopes out of every view', () => {
      const barred = deal().envelopes.flat();
      const state = deal(barred);
      for (const viewer of [0, 1, 2, 'spectator' as const]) {
        const shown = JSON.stringify(engine.view(state, viewer));
        expect(shown).not.toContain(JSON.stringify(state.envelopes[0]));
        expect(JSON.stringify(state)).not.toContain('exclude');
      }
    });

    it('refuses to deal when fewer than 30 words remain', () => {
      const { table } = registerWordEdition();
      const all = Object.keys(table.answers);
      expect(() => engine.create({ exclude: all.slice(29) }, 7, seats, 0)).toThrow();
      expect(
        engine.create({ exclude: all.slice(30) }, 7, seats, 0).state.envelopes.flat(),
      ).toHaveLength(30);
    });
  });

  // Owner 261216 (GAMES-22): the current edition deals only answers with ten or more hints above 95.0.
  describe('the current edition deals only answers with ten hints above 95.0', () => {
    const seats = [0, 1, 2].map((index) => ({ name: `s${String(index)}`, bot: false }));
    // The rows and columns of `expanded-2012-v2-tenths`, which come first, and the SHA-256 of its dealt answers.
    const EARLIER_WORDS = 165_038;
    const EARLIER_ANSWERS = 2012;
    const EARLIER_DEALT = '7b5d2be53c0b17bb056a461fc6018ccb64992a6083959521cb648768d5c4c9e8';

    it(
      'agrees answer by answer with a scan of every cell and with the list recorded at the build',
      { timeout: 120_000 },
      () => {
        const { table, data } = registerWordEdition(CURRENT_WORD_EDITION);
        const answers = Object.keys(table.answers);
        expect([table.words.length, answers.length]).toEqual([233_272, 2112]);
        expect(table.added).toEqual({ first: EARLIER_WORDS, everyday: 9113 });
        const counts = answers.map(() => 0);
        // The same count over the rows the earlier edition had.
        const earlierCounts = answers.slice(0, EARLIER_ANSWERS).map(() => 0);
        const exact: string[] = [];
        table.words.forEach((hint, row) => {
          for (let column = 0; column < answers.length; column += 1) {
            const cell = data.byte(row, column);
            if (cell <= 950) continue;
            const answer = defined(answers[column]);
            if (cell === 1000) exact.push(`${hint}/${answer}`);
            if (hint.includes(answer)) continue;
            counts[column] = defined(counts[column]) + 1;
            if (row < EARLIER_WORDS && column < EARLIER_ANSWERS)
              earlierCounts[column] = defined(earlierCounts[column]) + 1;
          }
        });
        const dealable = dealableAnswers(CURRENT_WORD_EDITION);
        expect(dealable).toEqual(answers.filter((_, column) => defined(counts[column]) >= 10));
        const scale = JSON.parse(
          readFileSync(join(WORD_DATA_DIR, 'editions', CURRENT_WORD_EDITION, 'scale.json'), 'utf8'),
        ) as { dealt: string[] };
        expect(dealable).toEqual(scale.dealt);
        expect(dealable).toHaveLength(540);

        // Every earlier pair kept its score, so the earlier rows and columns still give the 435 answers the removed
        // edition dealt; the digest was taken from that edition before it left the tree.
        const earlier = answers.filter((_, column) => (earlierCounts[column] ?? 0) >= 10);
        expect(earlier).toHaveLength(435);
        expect(createHash('sha256').update(earlier.join('\n')).digest('hex')).toBe(EARLIER_DEALT);
        const added = answers.slice(EARLIER_ANSWERS);
        expect(added).toHaveLength(100);
        const listed = new Set(dealable);
        expect([...earlier, ...added].filter((answer) => !listed.has(answer))).toEqual([]);
        for (const answer of ['고무', '양궁', '모내기']) expect(dealable).not.toContain(answer);
        expect(dealable).toContain('안방');
        // Only the exact word reads 100.
        expect(exact.sort()).toEqual(answers.map((answer) => `${answer}/${answer}`).sort());
      },
    );

    it('deals 180 different dealable words over six deals of a room, for 200 seeds', () => {
      const dealable = new Set(dealableAnswers(CURRENT_WORD_EDITION));
      for (let seed = 1; seed <= 200; seed += 1) {
        const deals: string[][] = [];
        for (let deal = 0; deal < 6; deal += 1) {
          const options = { edition: CURRENT_WORD_EDITION, exclude: deals.flat() };
          deals.push(engine.create(options, seed * 10 + deal, seats, 0).state.envelopes.flat());
        }
        const words = deals.flat();
        expect(words).toHaveLength(180);
        expect(new Set(words).size).toBe(180);
        expect(words.filter((word) => !dealable.has(word))).toEqual([]);
      }
      expect(dealableAnswers(LEGACY_WORD_EDITION)).toHaveLength(500);
    });

    it('refuses a deal with fewer than 30 dealable words left, though other answers remain', () => {
      const dealable = dealableAnswers(CURRENT_WORD_EDITION);
      const deal = (left: number) =>
        engine.create(
          { edition: CURRENT_WORD_EDITION, exclude: dealable.slice(left) },
          7,
          seats,
          0,
        );
      expect(() => deal(29)).toThrow(/not enough unused words/);
      expect(deal(30).state.envelopes.flat().sort()).toEqual(dealable.slice(0, 30).sort());
    });

    it('gives a shipped pair one score in tenths in the practice and as a hint', () => {
      const { table, data } = registerWordEdition(CURRENT_WORD_EDITION);
      const answers = Object.keys(table.answers);
      let step = engine.create({ edition: CURRENT_WORD_EDITION }, 3, seats, 0);
      const play = (seat: number, action: Parameters<typeof engine.act>[2]) => {
        const next = engine.act(step.state, seat, action, 1);
        if (isRejection(next)) throw new Error(next.reason);
        step = next;
      };
      const speaker = Number(step.state.order[0]?.slice(1));
      const secret = defined(step.state.envelopes[speaker]?.[0]);
      const cellOf = (row: number) => data.byte(row, answers.indexOf(secret));
      // A close word whose score has no half-point form, so a half-point reading could not show it.
      const row = defined(
        defined(table.answers[secret]).nearest.find(
          (index) => table.words[index] !== secret && cellOf(index) % 5 !== 0,
        ),
      );
      const hint = table.words[row];
      const score = cellOf(row) / 10;
      play(speaker, { type: 'practice', answer: secret, hint });
      expect(step.state.seats[speaker]?.practice).toEqual([{ answer: secret, hint, score }]);
      for (const seat of [0, 1, 2]) play(seat, { type: 'practice-done' });
      for (const seat of [0, 1, 2]) play(seat, { type: 'envelope', index: seat });
      for (const seat of [0, 1, 2])
        play(seat, { type: 'choose', value: step.state.envelopes[seat]?.[0] });
      play(speaker, { type: 'hint', value: hint });
      expect(step.state.hints).toMatchObject([{ word: hint, score }]);
      const shown = engine.view(step.state, 'spectator').boards.flatMap((board) => board.cells);
      expect(shown).toContainEqual(expect.objectContaining({ detail: `${score.toFixed(1)}%` }));
    });
  });
});

// GAMES-30: a computer presenter and the automatic clue give everyday words that do not contain the hidden word.
describe('word-compass words given for a presenter', () => {
  const act = (state: State, seat: number, action: Parameters<typeof engine.act>[2]) => {
    const next = engine.act(state, seat, action, defined(state.dueAt ?? undefined) - 1);
    if (isRejection(next)) throw new Error(next.reason);
    return next.state;
  };

  describe('the automatic clue on a fixture table', () => {
    const FIXTURE = 'test-everyday-clues';
    const syllable = (index: number) => String.fromCodePoint(0xac00 + index * 28);
    const ANSWERS = Array.from({ length: 30 }, (_, index) => `${syllable(index)}답`);
    // What a presenter types: thirty words a round below 95.0, outside every shortlist.
    const TYPED = Array.from({ length: 30 }, (_, index) => `${syllable(index)}멀`);
    // The shortlist of every answer, as presenter_hints.py orders it: everyday, rarer, then below 95.0.
    const SHORTLIST = { 흔한말: 950, 드문말: 980, 먼말: 600, 덜먼말: 800 };
    // Closer than the shortlist's everyday word but never in it; ten of them make every answer dealable.
    const NEAREST = Object.fromEntries(
      Array.from({ length: 10 }, (_, index) => [`${syllable(index)}옆`, 979 - index] as const),
    );
    const containing = (answer: string) => `${answer}나무`;

    beforeAll(() => {
      const shared = {
        ...SHORTLIST,
        ...NEAREST,
        ...Object.fromEntries(TYPED.map((word, index) => [word, 500 + index])),
      };
      const words = [...Object.keys(shared), ...ANSWERS, ...ANSWERS.map(containing)];
      const cell = (hint: string, answer: string) => {
        if (hint === answer) return 1000;
        return hint === containing(answer) ? 990 : ((shared as Record<string, number>)[hint] ?? 10);
      };
      const rows = words.map((_, index) => index);
      const answers = Object.fromEntries(
        ANSWERS.map((answer) => [
          answer,
          {
            nearest: rows
              .filter((row) => words[row] !== answer)
              .sort((a, b) => cell(defined(words[b]), answer) - cell(defined(words[a]), answer)),
            botHints: Object.keys(SHORTLIST).map((word) => words.indexOf(word)),
          },
        ]),
      );
      const scores = words.flatMap((hint) => ANSWERS.map((answer) => cell(hint, answer)));
      setWordData(wordDataFrom({ words, answers }, Uint16Array.from(scores), 10), FIXTURE);
    });

    /** Two people play on; every presenter types `typed`, ten a stage, and nobody guesses right. */
    function playLow(typed: (round: number) => readonly string[]) {
      const seats = ['one', 'two'].map((name) => ({ name, bot: false }));
      let { state } = engine.create({ edition: FIXTURE }, 5, seats, 0);
      for (const seat of [0, 1]) state = act(state, seat, { type: 'practice-done' });
      for (const seat of [0, 1]) state = act(state, seat, { type: 'envelope', index: seat });
      const clues: string[][] = [];
      while (state.phase !== 'finished') {
        if (state.phase === 'choose') {
          for (const [index, seat] of state.seats.entries()) {
            const value = state.envelopes[index]?.find((word) => word !== seat.firstWord);
            state = act(state, index, { type: 'choose', value });
          }
        } else if (state.phase === 'hints') {
          const speaker = Number(state.speaker?.slice(1));
          const { round, stage } = state;
          for (const value of typed(round).slice((stage - 1) * 10, stage * 10))
            state = act(state, speaker, { type: 'hint', value });
          // Ten low hints always end the stage, with one clue that was not shown before.
          expect(state).toMatchObject({ phase: 'guesses', round, stage });
          const shown = state.hints.map((hint) => hint.word);
          expect(new Set(shown).size).toBe(stage * 11);
          expect(shown.filter((word) => word.includes(state.secret ?? ''))).toEqual([]);
          if (stage === 1) clues.push([]);
          clues.at(-1)?.push(
            ...state.hints
              .filter((hint) => hint.automatic)
              .slice(-1)
              .map((hint) => hint.word),
          );
        } else if (state.phase === 'guesses') {
          state = act(state, state.speaker === 'p0' ? 1 : 0, { type: 'guess', value: '틀린말' });
        } else state = engine.advance(state, state.dueAt ?? Infinity).state;
      }
      return clues;
    }

    it('takes the first listed word that starts guessing, then the highest-scoring listed word', () => {
      // 흔한말 at exactly 95.0 comes before 드문말 at 98.0, and 덜먼말 at 80.0 before 먼말 at 60.0.
      const clues = ['흔한말', '드문말', '덜먼말'];
      expect(playLow(() => TYPED)).toEqual([clues, clues, clues, clues]);
    });

    it('takes the closest word without the answer once the shortlist is used up', () => {
      const typed = ['먼말', '덜먼말', ...TYPED.slice(2)];
      const usedUp = ['흔한말', '드문말', `${syllable(0)}옆`];
      const listed = ['흔한말', '드문말', '덜먼말'];
      expect(playLow((round) => (round === 1 ? TYPED : typed))).toEqual([
        listed,
        listed,
        usedUp,
        usedUp,
      ]);
    });

    it('leaves a person free to give a word that contains the answer', () => {
      const seats = ['one', 'two'].map((name) => ({ name, bot: false }));
      let { state } = engine.create({ edition: FIXTURE }, 5, seats, 0);
      for (const seat of [0, 1]) state = act(state, seat, { type: 'practice-done' });
      for (const seat of [0, 1]) state = act(state, seat, { type: 'envelope', index: seat });
      for (const seat of [0, 1])
        state = act(state, seat, { type: 'choose', value: state.envelopes[seat]?.[0] });
      const value = containing(state.secret ?? '');
      state = act(state, Number(state.speaker?.slice(1)), { type: 'hint', value });
      expect(state.hints).toMatchObject([{ word: value, score: 99, automatic: false }]);
      expect(state.phase).toBe('guesses');
    });
  });

  describe('on the shipped edition', () => {
    it.each(BOT_LEVELS.map(({ id }) => id))(
      'never repeats a word or gives one containing the answer at %s, in its 40 of 200 matches',
      { timeout: 120_000 },
      (botDifficulty) => {
        const seats = [0, 1, 2].map((index) => ({ name: `bot${String(index)}`, bot: true }));
        const wrong: string[] = [];
        let given = 0;
        for (let seed = 1; seed <= 40; seed += 1) {
          let step = engine.create(
            { edition: CURRENT_WORD_EDITION, botDifficulty },
            seed,
            seats,
            0,
          );
          while (step.deadline !== null) {
            step = engine.advance(step.state, step.deadline);
            const { hints, secret, phase } = step.state;
            if (phase !== 'guesses' || !secret) continue;
            const shown = hints.map((hint) => hint.word);
            given += 1;
            if (new Set(shown).size !== shown.length || shown.some((word) => word.includes(secret)))
              wrong.push(`${String(seed)} ${secret}: ${shown.join(' ')}`);
          }
          expect(step.state.phase).toBe('finished');
        }
        expect(wrong).toEqual([]);
        // Three presenters in two rounds, each reaching a guess at least once.
        expect(given).toBeGreaterThanOrEqual(40 * 6);
      },
    );

    it('scores 고무나무 for 고무 in the practice and as a hint', () => {
      const { table, data } = registerWordEdition(CURRENT_WORD_EDITION);
      const score =
        data.byte(table.words.indexOf('고무나무'), Object.keys(table.answers).indexOf('고무')) / 10;
      const seats = ['one', 'two'].map((name) => ({ name, bot: false }));
      let { state } = engine.create({ edition: CURRENT_WORD_EDITION }, 5, seats, 0);
      state = act(state, 0, { type: 'practice', answer: '고무', hint: '고무나무' });
      expect(state.seats[0]?.practice).toEqual([{ answer: '고무', hint: '고무나무', score }]);
      // New games no longer deal 고무, so it is put into the envelopes by hand.
      state = { ...state, envelopes: state.envelopes.map((words) => ['고무', ...words.slice(1)]) };
      for (const seat of [0, 1]) state = act(state, seat, { type: 'practice-done' });
      for (const seat of [0, 1]) state = act(state, seat, { type: 'envelope', index: seat });
      for (const seat of [0, 1]) state = act(state, seat, { type: 'choose', value: '고무' });
      state = act(state, Number(state.speaker?.slice(1)), { type: 'hint', value: '고무나무' });
      expect(state.hints).toMatchObject([{ word: '고무나무', score }]);
    });
  });
});
