import { describe, it } from 'vitest';
import engine from '../../src/games/secret-code.ts';
import type { SeatInfo } from '../../src/types.ts';
import { recordGolden, writeGolden, type GoldenScriptInput } from '../golden-record.ts';
import { asRecorded } from './replay.ts';

// Records packages/engine/test/golden/secret-code.json.gz from the current engine (T214). Seat 0 buzzes on the first
// problem and says a wrong code, then buzzes on the next problem it can answer, places the four cards one by one in
// reverse order and locks them; the computers play their own moves. The first four records are step 3; the last two
// are steps 1 and 5.
// GOLDEN_WRITE=secret-code pnpm vitest run packages/engine/test/games/secret-code.record.test.ts
const id = 'secret-code';
const seed = 20261207;

type State = Parameters<typeof engine.act>[0];

const table = (bots: number, botDifficulty: 'easy' | 'hard'): SeatInfo[] => [
  { name: 'seat0', bot: false },
  ...Array.from({ length: bots }, (_, index) => ({
    name: `seat${String(index + 1)}`,
    bot: true,
    botDifficulty,
  })),
];

function script() {
  let missed = false;
  return (state: unknown, index: number): GoldenScriptInput | null => {
    if (index === 0) return { kind: 'create' };
    if (index === 1) return { kind: 'act', seat: 0, action: { type: 'golden-probe' } };
    const game = state as State;
    if (game.phase === 'finished') return null;
    const seat = game.seats[0];
    const open = !seat?.solved && !game.waiting.includes('p0');
    if (open && game.phase === 'deduce') return { kind: 'act', seat: 0, action: { type: 'buzz' } };
    if (open && game.phase === 'buzz' && game.buzz === 'p0') {
      if (!missed) {
        missed = true;
        const wrong = game.layout.deck
          .map((card) => card.id)
          .filter((card) => !game.layout.solution.includes(card))
          .slice(0, 4)
          .join('');
        return { kind: 'act', seat: 0, action: { type: 'say', value: wrong } };
      }
      const rack = game.marks.p0 ?? [];
      const next = Array.from(game.layout.solution)
        .reverse()
        .find((card) => !rack.includes(card));
      return next
        ? { kind: 'act', seat: 0, action: { type: 'pick', card: next } }
        : { kind: 'act', seat: 0, action: { type: 'lock' } };
    }
    return { kind: 'advance' };
  };
}

describe.skipIf(process.env.GOLDEN_WRITE !== id)('record secret-code', () => {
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
