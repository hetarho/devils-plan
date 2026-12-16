/// <reference types="node" />
import { beforeAll, describe, it } from 'vitest';
import engine, {
  CURRENT_WORD_EDITION,
  type WordCompassState,
  type WordData,
} from '../../src/games/word-compass.ts';
import { thresholdCell } from '../../src/games/word-compass/words.ts';
import { registerWordEdition } from '../../calibration/word-data.ts';
import type { SeatInfo } from '../../src/types.ts';
import { recordGolden, writeGolden, type GoldenScriptInput } from '../golden-record.ts';
import { asRecorded } from './replay.ts';

// Records packages/engine/test/golden/word-compass.json.gz from the current engine and data (T235). The shapes are
// those of the earlier fixture: one round, step 3, seed 20261207, two and three seats with easy or hard computers.
// Seat 0 tries two practice lookups, marks done, takes envelope 0, chooses a word, and plays through public
// actions only: a presenter hint and a guess that are not words (refused) before the computers go on at their own
// pace.
// T272: the fixture holds both editions, the four shapes on the original table first (unchanged since T235, so a game
// dealt before the switch keeps replaying) and the same four on the current edition. On the current edition seat 0
// also gives a real hint (the closest word that scores at least 95%) and a real guess, so the record holds the 95%
// transition and the scoring of a typed answer.
// GOLDEN_WRITE=word-compass pnpm vitest run packages/engine/test/games/word-compass.record.test.ts
const id = 'word-compass';
const seed = 20261207;

let original: WordData;
let current: WordData;
beforeAll(() => {
  original = registerWordEdition().data;
  current = registerWordEdition(CURRENT_WORD_EDITION).data;
});

/** The closest words of `secret` that score at least 95% without being the secret. */
function closeHint(secret: string): string | undefined {
  const column = Object.keys(current.answers).indexOf(secret);
  return (current.answers[secret]?.nearest ?? [])
    .map((index) => current.words[index] ?? '')
    .find(
      (word) =>
        word !== secret &&
        current.byte(current.words.indexOf(word), column) >= thresholdCell(current),
    );
}

const table = (bots: number, botDifficulty: 'easy' | 'hard'): SeatInfo[] => [
  { name: 'seat0', bot: false },
  ...Array.from({ length: bots }, (_, index) => ({
    name: `seat${String(index + 1)}`,
    bot: true,
    botDifficulty,
  })),
];

const WORDS = ['냄비', '고등어'];

function script(real: boolean) {
  const data = real ? current : original;
  const answer = Object.keys(data.answers)[0];
  const hint = data.words.find((word) => word !== answer);
  let acted = false;
  let chosen = 0;
  return (state: unknown, index: number): GoldenScriptInput | null => {
    if (index === 0) return { kind: 'create' };
    if (index === 1)
      return { kind: 'act', seat: 0, action: { type: 'practice', answer, hint: answer } };
    if (index === 2) return { kind: 'act', seat: 0, action: { type: 'practice', answer, hint } };
    if (index === 3) return { kind: 'act', seat: 0, action: { type: 'practice-done' } };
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
      const options = (game.envelopes[mine?.envelope ?? 0] ?? []).filter(
        (word) => word !== mine?.firstWord,
      );
      const wanted = WORDS[chosen % WORDS.length];
      const value = wanted !== undefined && options.includes(wanted) ? wanted : options[0];
      chosen += 1;
      return { kind: 'act', seat: 0, action: { type: 'choose', value } };
    }
    if (game.phase === 'hints' && game.speaker === 'p0') {
      const hint = real && game.secret ? closeHint(game.secret) : undefined;
      return { kind: 'act', seat: 0, action: { type: 'hint', value: hint ?? 0 } };
    }
    if (game.phase === 'guesses' && game.speaker !== 'p0') {
      return { kind: 'act', seat: 0, action: { type: 'guess', value: real ? game.secret : 0 } };
    }
    acted = false;
    return { kind: 'advance' };
  };
}

describe.skipIf(process.env.GOLDEN_WRITE !== id)('record word-compass', () => {
  it('writes the fixture', () => {
    const shapes = [
      [1, 'easy'],
      [1, 'hard'],
      [2, 'easy'],
      [2, 'hard'],
    ] as const;
    const records = [undefined, CURRENT_WORD_EDITION].flatMap((edition) =>
      shapes.map(([bots, botDifficulty]) =>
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
            ...(edition !== undefined && { edition }),
          },
          seed,
          seats: table(bots, botDifficulty),
          actSeat: 0,
          script: script(edition !== undefined),
        }),
      ),
    );
    writeGolden(id, records);
  });
});
