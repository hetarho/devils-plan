import { describe, it } from 'vitest';
import engine, { type MemoryHandsState } from '../../src/games/memory-hands.ts';
import type { SeatInfo } from '../../src/types.ts';
import { recordGolden, writeGolden, type GoldenScriptInput } from '../golden-record.ts';
import { asRecorded } from './replay.ts';

// Records packages/engine/test/golden/memory-hands.json.gz from the current engine (T209). Seat 0 votes for naming,
// names the last opponent it may, marks cards A and B (after one refused mark outside the board) and locks them; the
// computers play their own moves. The first four records are step 3's 16 cards; the last two are the 9 and 12 card steps.
// GOLDEN_WRITE=memory-hands pnpm vitest run packages/engine/test/games/memory-hands.record.test.ts
const id = 'memory-hands';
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
  const named = new Set<number>();
  return (state: unknown, index: number): GoldenScriptInput | null => {
    if (index === 0) return { kind: 'create' };
    if (index === 1) return { kind: 'act', seat: 0, action: { type: 'golden-probe' } };
    const game = state as MemoryHandsState;
    if (game.phase === 'finished') return null;
    const key = game.turn;
    if (game.phase === 'mode' && !game.votes.p0) {
      return { kind: 'act', seat: 0, action: { type: 'mode', value: 'pick' } };
    }
    if (game.phase === 'pick' && game.challenger === 'p0' && !named.has(key)) {
      named.add(key);
      return { kind: 'act', seat: 0, action: { type: 'name', target: game.options?.at(-1) } };
    }
    if (game.phase === 'mark' && game.duel?.includes('p0') && !game.locked?.includes('p0')) {
      const marks = game.marks?.p0 ?? [];
      if (!named.has(key * 10 + 1)) {
        named.add(key * 10 + 1);
        return { kind: 'act', seat: 0, action: { type: 'mark', index: 99 } };
      }
      if (marks.length < 2) {
        return { kind: 'act', seat: 0, action: { type: 'mark', index: marks.length } };
      }
      return { kind: 'act', seat: 0, action: { type: 'lock' } };
    }
    return { kind: 'advance' };
  };
}

describe.skipIf(process.env.GOLDEN_WRITE !== id)('record memory-hands', () => {
  it('writes the fixture', () => {
    const records = (
      [
        [1, 'easy', '3'],
        [1, 'hard', '3'],
        [2, 'easy', '3'],
        [2, 'hard', '3'],
        [1, 'easy', '1'],
        [1, 'easy', '2'],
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
