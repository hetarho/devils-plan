/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, it } from 'vitest';
import engine, {
  setWordData,
  wordDataFrom,
  type WordCompassState,
  type WordTable,
} from '../../src/games/word-compass.ts';
import type { SeatInfo } from '../../src/types.ts';
import { recordGolden, writeGolden, type GoldenScriptInput } from '../golden-record.ts';
import { asRecorded } from './replay.ts';

// Records packages/engine/test/golden/word-compass.json.gz from the current engine and data (T235). The shapes are
// those of the earlier fixture: one round, step 3, seed 20261207, two and three seats with easy or hard computers.
// Seat 0 asks for a probe (refused), takes envelope 0, chooses a word, and answers each stage through public
// actions only: a presenter hint and a guess that are not words (refused) before the computers go on at their own
// pace.
// GOLDEN_WRITE=word-compass pnpm vitest run packages/engine/test/games/word-compass.record.test.ts
const id = 'word-compass';
const seed = 20261207;
const dataDir = new URL('../../../../apps/server/word-data/', import.meta.url);

beforeAll(() => {
  const table = JSON.parse(
    gunzipSync(readFileSync(new URL('association.json.gz', dataDir))).toString('utf8'),
  ) as WordTable;
  setWordData(wordDataFrom(table, readFileSync(new URL('scores.bin', dataDir))));
});

const table = (bots: number, botDifficulty: 'easy' | 'hard'): SeatInfo[] => [
  { name: 'seat0', bot: false },
  ...Array.from({ length: bots }, (_, index) => ({
    name: `seat${String(index + 1)}`,
    bot: true,
    botDifficulty,
  })),
];

const WORDS = ['냄비', '고등어'];

function script() {
  let acted = false;
  let chosen = 0;
  return (state: unknown, index: number): GoldenScriptInput | null => {
    if (index === 0) return { kind: 'create' };
    if (index === 1) return { kind: 'act', seat: 0, action: { type: 'golden-probe' } };
    const game = state as WordCompassState;
    if (game.phase === 'finished') return null;
    // Every other step is an advance, so the computers keep their pace.
    if (acted) {
      acted = false;
      return { kind: 'advance' };
    }
    const mine = game.seats.find((seat) => seat.id === 'p0');
    acted = true;
    if (game.phase === 'envelopes' && mine?.envelope === undefined) {
      return { kind: 'act', seat: 0, action: { type: 'envelope', index: 0 } };
    }
    if (game.phase === 'choose' && !mine?.word) {
      const value = WORDS[chosen % WORDS.length];
      chosen += 1;
      return { kind: 'act', seat: 0, action: { type: 'choose', value } };
    }
    if (game.phase === 'hints' && game.speaker === 'p0') {
      return { kind: 'act', seat: 0, action: { type: 'hint', value: 0 } };
    }
    if (game.phase === 'guesses' && game.speaker !== 'p0') {
      return { kind: 'act', seat: 0, action: { type: 'guess', value: 0 } };
    }
    acted = false;
    return { kind: 'advance' };
  };
}

describe.skipIf(process.env.GOLDEN_WRITE !== id)('record word-compass', () => {
  it('writes the fixture', () => {
    const records = (
      [
        [1, 'easy'],
        [1, 'hard'],
        [2, 'easy'],
        [2, 'hard'],
      ] as const
    ).map(([bots, botDifficulty]) =>
      recordGolden({
        engine: asRecorded(engine),
        id,
        options: {
          players: table(bots, botDifficulty).map((seat, index) => ({
            id: `p${String(index)}`,
            ...seat,
          })),
          seed,
          rounds: 1,
          difficulty: 'normal',
          botDifficulty,
        },
        seed,
        seats: table(bots, botDifficulty),
        actSeat: 0,
        script: script(),
      }),
    );
    writeGolden(id, records);
  });
});
