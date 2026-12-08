import { describe, it } from 'vitest';
import engine from '../../src/games/symmetric.ts';
import type { SeatInfo } from '../../src/types.ts';
import { recordGolden, writeGolden, type GoldenScriptInput } from '../golden-record.ts';
import { asRecorded } from './replay.ts';

// Records packages/engine/test/golden/symmetric.json.gz from the current engine (T220). Seat 0 poses a piece and then
// the computers race on their own. The first four records are step 3 (two and three seats); the last three are steps 1, 4
// and 5.
// GOLDEN_WRITE=symmetric pnpm vitest run packages/engine/test/games/symmetric.record.test.ts
const id = 'symmetric';
const seed = 20261207;

const table = (bots: number, botDifficulty: 'easy' | 'hard'): SeatInfo[] => [
  { name: 'seat0', bot: false },
  ...Array.from({ length: bots }, (_, index) => ({
    name: `seat${String(index + 1)}`,
    bot: true,
    botDifficulty,
  })),
];

const script = (_state: unknown, index: number): GoldenScriptInput | null => {
  if (index === 0) return { kind: 'create' };
  if (index === 1) return { kind: 'act', seat: 0, action: { type: 'golden-probe' } };
  if (index === 2)
    return {
      kind: 'act',
      seat: 0,
      action: { type: 'pose', set: 0, piece: 0, x: 300, y: 200, angle: 30 },
    };
  return index > 3 ? null : { kind: 'advance' };
};

describe.skipIf(process.env.GOLDEN_WRITE !== id)('record symmetric', () => {
  it('writes the fixture', () => {
    const records = (
      [
        [1, 'easy', '3'],
        [1, 'hard', '3'],
        [2, 'easy', '3'],
        [2, 'hard', '3'],
        [1, 'easy', '1'],
        [1, 'easy', '4'],
        [1, 'easy', '5'],
      ] as const
    ).map(([bots, botDifficulty, difficulty]) =>
      recordGolden({
        engine: asRecorded(engine),
        id,
        options: { difficulty, botDifficulty, rounds: 1 },
        seed,
        seats: table(bots, botDifficulty),
        actSeat: 0,
        script,
      }),
    );
    writeGolden(id, records);
  });
});
