/// <reference types="node" />
import { beforeAll, describe, expect, it } from 'vitest';
import engine, {
  CURRENT_WORD_EDITION,
  dealableAnswers,
  LEGACY_WORD_EDITION,
} from '../../src/games/word-compass.ts';
import { registerWordEdition } from '../../calibration/word-data.ts';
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

// The association data is the server's: apps/server/word-data, read by the shared calibration reader.

beforeAll(() => {
  registerWordEdition();
  registerWordEdition(CURRENT_WORD_EDITION);
});

const records = goldenRecords('word-compass');
// The fixture holds each shape twice, first on the original table and then on the current edition (T272).
const editionOf = (record: (typeof records)[number]): string =>
  (record.options as { edition?: string }).edition ?? LEGACY_WORD_EDITION;
const named = records.map(
  (record) => [`${recordName(record)} on ${editionOf(record)}`, record] as const,
);
type State = Parameters<typeof engine.act>[0];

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

  // Owner 261210 (GAMES-22): the current edition deals only answers with five or more other words at 95%.
  describe('the current edition deals only answers with five words at 95%', () => {
    const seats = [0, 1, 2].map((index) => ({ name: `s${String(index)}`, bot: false }));

    it(
      'counts five other words at 95% or more for every dealable answer and none of the rest',
      { timeout: 30_000 },
      () => {
        const { table, data } = registerWordEdition(CURRENT_WORD_EDITION);
        const dealable = new Set(dealableAnswers(CURRENT_WORD_EDITION));
        // 972 of 2,012 in `expanded-2012-v2`: the count a scan of every score row gave on 261210 (691 in v1).
        expect(dealable.size).toBe(972);
        const rows = new Map(table.words.map((word, row) => [word, row]));
        Object.keys(table.answers).forEach((answer, column) => {
          const own = rows.get(answer);
          // `nearest` runs from the closest word down; its first six hold the answer itself at most once.
          const high = defined(table.answers[answer])
            .nearest.slice(0, 6)
            .filter((hint) => hint !== own && data.byte(hint, column) >= 190).length;
          expect([answer, high >= 5]).toEqual([answer, dealable.has(answer)]);
        });
      },
    );

    it('deals every envelope word from them over many seeds, the original table from its whole bank', () => {
      const dealable = new Set(dealableAnswers(CURRENT_WORD_EDITION));
      for (let seed = 1; seed <= 200; seed += 1) {
        const words = engine
          .create({ edition: CURRENT_WORD_EDITION }, seed, seats, 0)
          .state.envelopes.flat();
        expect(words.filter((word) => !dealable.has(word))).toEqual([]);
      }
      expect(dealableAnswers(LEGACY_WORD_EDITION)).toHaveLength(500);
    });
  });
});
