import { describe, it } from 'vitest';
import engine, { type TowerState } from '../../src/games/equation-tower.ts';
import type { SeatInfo } from '../../src/types.ts';
import { recordGolden, writeGolden, type GoldenScriptInput } from '../golden-record.ts';
import { asRecorded } from './replay.ts';

// Records packages/engine/test/golden/equation-tower.json.gz from the current engine (T216). Seat 0 asks to void the
// first problem, then buzzes in every bidding and declares 14 moves; the computers play their own moves. The first
// four records are step 3; the last two are steps 1 and 5.
// GOLDEN_WRITE=equation-tower pnpm vitest run packages/engine/test/games/equation-tower.record.test.ts
const id = 'equation-tower';
const seed = 20261207;

const table = (bots: number, botDifficulty: 'easy' | 'hard'): SeatInfo[] => [
  { name: 'seat0', bot: false },
  ...Array.from({ length: bots }, (_, index) => ({
    name: `seat${String(index + 1)}`,
    bot: true,
    botDifficulty,
  })),
];

function script() {
  let skipped = false;
  return (state: unknown, index: number): GoldenScriptInput | null => {
    if (index === 0) return { kind: 'create' };
    if (index === 1) return { kind: 'act', seat: 0, action: { type: 'golden-probe' } };
    const game = state as TowerState;
    if (game.phase === 'finished') return null;
    if (game.phase === 'bid' && !game.attempted.includes('p0') && !game.skipped.includes('p0')) {
      if (!skipped && game.bids.length === 0) {
        skipped = true;
        return { kind: 'act', seat: 0, action: { type: 'skip' } };
      }
      return { kind: 'act', seat: 0, action: { type: 'buzz' } };
    }
    if (game.phase === 'declare' && game.declarer === 'p0') {
      return { kind: 'act', seat: 0, action: { type: 'limit', limit: 14 } };
    }
    return { kind: 'advance' };
  };
}

describe.skipIf(process.env.GOLDEN_WRITE !== id)('record equation-tower', () => {
  it('writes the fixture', () => {
    const records = (
      [
        [1, 'easy', '3'],
        [1, 'hard', '3'],
        [2, 'easy', '3'],
        [2, 'hard', '3'],
        [1, 'easy', '1'],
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
        script: script(),
      }),
    );
    writeGolden(id, records);
  });
});
