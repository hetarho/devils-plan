import { describe, it } from 'vitest';
import engine from '../../src/games/loop-fence.ts';
import type { SeatInfo } from '../../src/types.ts';
import { recordGolden, writeGolden, type GoldenScriptInput } from '../golden-record.ts';
import { asRecorded } from './replay.ts';

// Records packages/engine/test/golden/loop-fence.json.gz from the current engine (T206): step 3 deals a 6×6 board
// from fence-puzzle.ts. Seat 0 probes a refusal, picks the fence tool, draws one edge, buzzes a wrong answer, then
// the computer seats play on.
// GOLDEN_WRITE=loop-fence pnpm vitest run packages/engine/test/games/loop-fence.record.test.ts
const id = 'loop-fence';
const seed = 20261207;

const table = (bots: number, botDifficulty: 'easy' | 'hard'): SeatInfo[] => [
  { name: 'seat0', bot: false },
  ...Array.from({ length: bots }, (_, index) => ({
    name: `seat${String(index + 1)}`,
    bot: true,
    botDifficulty,
  })),
];

const plan: GoldenScriptInput[] = [
  { kind: 'create' },
  { kind: 'act', seat: 0, action: { type: 'golden-probe' } },
  { kind: 'act', seat: 0, action: { type: 'tool', tool: 'fence' } },
  { kind: 'act', seat: 0, action: { type: 'edge', from: 0, to: 1 } },
  { kind: 'act', seat: 0, action: { type: 'buzz' } },
  { kind: 'advance' },
];

describe.skipIf(process.env.GOLDEN_WRITE !== id)('record loop-fence', () => {
  it('writes the fixture', () => {
    const records = (
      [
        [1, 'easy'],
        [1, 'hard'],
        [2, 'easy'],
        [2, 'hard'],
        [3, 'hard'],
      ] as const
    ).map(([bots, botDifficulty]) =>
      recordGolden({
        engine: asRecorded(engine),
        id,
        options: { difficulty: '3', botDifficulty },
        seed,
        seats: table(bots, botDifficulty),
        actSeat: 0,
        script: (_state, index) => plan[index] ?? null,
      }),
    );
    writeGolden(id, records);
  });
});
