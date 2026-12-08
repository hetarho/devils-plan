import { describe, it } from 'vitest';
import engine, { equations, type EquationState } from '../../src/games/equation-code.ts';
import type { SeatInfo } from '../../src/types.ts';
import { recordGolden, writeGolden, type GoldenScriptInput } from '../golden-record.ts';
import { asRecorded } from './replay.ts';

// Records packages/engine/test/golden/equation-code.json.gz from the current engine (T221). Seat 0 seals a pool
// equation, tries two other equations as guesses and then reads the computer's sealed equation, so the match ends in
// a win for seat 0 unless the computer solves seat 0's first. The first two records are step 3 (an easy and a hard
// computer); the last two are steps 1 and 5.
// GOLDEN_WRITE=equation-code pnpm vitest run packages/engine/test/games/equation-code.record.test.ts
const id = 'equation-code';
const seed = 20261207;

const table = (botDifficulty: 'easy' | 'hard'): SeatInfo[] => [
  { name: 'seat0', bot: false },
  { name: 'seat1', bot: true, botDifficulty },
];

const script = (state: unknown, index: number): GoldenScriptInput | null => {
  if (index === 0) return { kind: 'create' };
  if (index === 1) return { kind: 'act', seat: 0, action: { type: 'golden-probe' } };
  const game = state as EquationState;
  if (game.phase === 'finished') return null;
  const draft = game.drafts.p0 ?? '';
  const target =
    game.phase === 'seal' && !Object.hasOwn(game.hidden, 'p0')
      ? equations(game.length)[0]
      : game.phase === 'signals' && !Object.hasOwn(game.pending, 'p0')
        ? game.round < 3
          ? equations(game.length)[game.round]
          : game.hidden.p1
        : undefined;
  if (target === undefined) return { kind: 'advance' };
  const token = target[draft.length];
  return token === undefined
    ? { kind: 'act', seat: 0, action: { type: 'lock' } }
    : { kind: 'act', seat: 0, action: { type: 'tile', token } };
};

describe.skipIf(process.env.GOLDEN_WRITE !== id)('record equation-code', () => {
  it('writes the fixture', () => {
    const records = (
      [
        ['easy', '3'],
        ['hard', '3'],
        ['easy', '1'],
        ['easy', '5'],
      ] as const
    ).map(([botDifficulty, difficulty]) =>
      recordGolden({
        engine: asRecorded(engine),
        id,
        options: { difficulty, botDifficulty, rounds: 1 },
        seed,
        seats: table(botDifficulty),
        actSeat: 0,
        script,
      }),
    );
    writeGolden(id, records);
  });
});
