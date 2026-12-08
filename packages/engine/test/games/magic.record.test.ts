import { describe, it } from 'vitest';
import engine, { type MagicState } from '../../src/games/magic.ts';
import { recordGolden, writeGolden, type GoldenScriptInput } from '../golden-record.ts';
import { asRecorded } from './replay.ts';

// Records packages/engine/test/golden/magic.json.gz from the current engine (T215). Seat 0 is the challenger: it
// places and takes back a tile. The 3×3 record then solves the square and takes the pieces; the others let the limit
// run out. The first two records are step 3, then steps 1, 2 and 5.
// GOLDEN_WRITE=magic pnpm vitest run packages/engine/test/games/magic.record.test.ts
const id = 'magic';
const seed = 20261207;

function script(solve: boolean) {
  return (state: unknown, index: number): GoldenScriptInput | null => {
    if (index === 0) return { kind: 'create' };
    if (index === 1) return { kind: 'act', seat: 0, action: { type: 'golden-probe' } };
    if (index === 2) return { kind: 'act', seat: 0, action: { type: 'place', block: 2, cell: 0 } };
    if (index === 3) return { kind: 'act', seat: 0, action: { type: 'retrieve', block: 2 } };
    const game = state as MagicState;
    if (game.phase === 'finished') return null;
    if (solve && game.phase === 'reward') {
      return { kind: 'act', seat: 0, action: { type: 'reward', choice: 'pieces' } };
    }
    const cells = game.players[0]?.cells ?? [];
    const cell = game.solution.findIndex((block, at) => cells[at] !== block);
    if (solve && cell !== -1) {
      return { kind: 'act', seat: 0, action: { type: 'place', block: game.solution[cell], cell } };
    }
    return { kind: 'advance' };
  };
}

describe.skipIf(process.env.GOLDEN_WRITE !== id)('record magic', () => {
  it('writes the fixture', () => {
    const records = (
      [
        ['3', 'easy', false],
        ['3', 'hard', false],
        ['1', 'easy', true],
        ['2', 'easy', false],
        ['5', 'hard', false],
      ] as const
    ).map(([difficulty, botDifficulty, solve]) =>
      recordGolden({
        engine: asRecorded(engine),
        id,
        options: { difficulty, botDifficulty, rounds: 1 },
        seed,
        seats: [{ name: 'seat0', bot: false }],
        actSeat: 0,
        script: script(solve),
      }),
    );
    writeGolden(id, records);
  });
});
