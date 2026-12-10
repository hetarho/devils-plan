import { describe, it } from 'vitest';
import engine, { type HiLoState } from '../../src/games/hi-lo.ts';
import { recordGolden, writeGolden, type GoldenScriptInput } from '../golden-record.ts';
import { asRecorded } from './replay.ts';

const id = 'hi-lo';

describe.skipIf(process.env.GOLDEN_WRITE !== id)('record hi-lo', () => {
  it('writes the fixture', () => {
    const records = (
      [
        [3, 'easy'],
        [4, 'hard'],
      ] as const
    ).map(([count, botDifficulty]) =>
      recordGolden({
        engine: asRecorded(engine),
        id,
        options: { botDifficulty },
        seed: 20261207,
        seats: Array.from({ length: count }, (_, index) => ({
          name: `seat${String(index)}`,
          bot: index !== 0,
          ...(index !== 0 && { botDifficulty }),
        })),
        actSeat: 0,
        script: (state, index): GoldenScriptInput | null => {
          if (index === 0) return { kind: 'create' };
          if (index === 1) return { kind: 'act', seat: 0, action: { type: 'golden-probe' } };
          const game = state as HiLoState;
          if (game.phase === 'finished') return null;
          return game.phase === 'bet' && game.actor === 0
            ? { kind: 'act', seat: 0, action: { type: game.bet === 0 ? 'check' : 'call' } }
            : { kind: 'advance' };
        },
      }),
    );
    writeGolden(id, records);
  });
});
