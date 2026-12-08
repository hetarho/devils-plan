import { describe, it } from 'vitest';
import engine, { type LinkState } from '../../src/games/color-path.ts';
import type { SeatInfo } from '../../src/types.ts';
import { recordGolden, writeGolden, type GoldenScriptInput } from '../golden-record.ts';
import { asRecorded } from './replay.ts';

// Records packages/engine/test/golden/color-path.json.gz from the current engine (T222). Seat 0 places the first
// unused colours on the first free cells when it is its turn, picks the lead and, when the computer declares the board
// impossible, starts a route and takes one step before giving the proof up. The first two records are step 3 (an easy and
// a hard computer); the last two are steps 1 and 5.
// GOLDEN_WRITE=color-path pnpm vitest run packages/engine/test/games/color-path.record.test.ts
const id = 'color-path';
const seed = 20261207;

const table = (botDifficulty: 'easy' | 'hard'): SeatInfo[] => [
  { name: 'seat0', bot: false },
  { name: 'seat1', bot: true, botDifficulty },
];

const script = (state: unknown, index: number): GoldenScriptInput | null => {
  if (index === 0) return { kind: 'create' };
  if (index === 1) return { kind: 'act', seat: 0, action: { type: 'golden-probe' } };
  const game = state as LinkState;
  if (game.phase === 'finished') return null;
  if (game.phase === 'lead' && game.active === 0) {
    return { kind: 'act', seat: 0, action: { type: 'lead', first: true } };
  }
  if (game.phase === 'place' && game.active === 0) {
    const standing = new Set(game.pairs.flatMap((pair) => pair.ends));
    const color = game.pairs.findIndex(
      (pair, at) => !pair.fixed && pair.ends.length < 2 && !game.used.includes(at),
    );
    const cell = Array.from({ length: game.size ** 2 }, (_, at) => at).find(
      (at) => !standing.has(at),
    );
    if (color >= 0 && cell !== undefined) {
      return { kind: 'act', seat: 0, action: { type: 'place', color, cell } };
    }
  }
  if (game.phase === 'proof' && game.prover === 0) {
    if (!game.route) {
      const color = game.pairs.findIndex((pair) => pair.ends.length > 0);
      return { kind: 'act', seat: 0, action: { type: 'trace-color', color } };
    }
    const head = game.route.cells.at(-1) ?? 0;
    const side = game.size;
    const next = [head + side, head - side, head + 1, head - 1].find(
      (cell) =>
        cell >= 0 &&
        cell < side ** 2 &&
        Math.abs((cell % side) - (head % side)) <= 1 &&
        !game.pairs.some((pair) => pair.ends.includes(cell)) &&
        !game.route?.cells.includes(cell),
    );
    return game.route.cells.length === 1 && next !== undefined
      ? { kind: 'act', seat: 0, action: { type: 'trace', cell: next } }
      : { kind: 'act', seat: 0, action: { type: 'concede' } };
  }
  return { kind: 'advance' };
};

describe.skipIf(process.env.GOLDEN_WRITE !== id)('record color-path', () => {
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
