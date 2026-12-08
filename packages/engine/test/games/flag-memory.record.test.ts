import { describe, it } from 'vitest';
import engine from '../../src/games/flag-memory.ts';
import type { SeatInfo } from '../../src/types.ts';
import { recordGolden, writeGolden, type GoldenScriptInput } from '../golden-record.ts';
import { asRecorded } from './replay.ts';

// Records packages/engine/test/golden/flag-memory.json.gz from the current engine (T210). Seat 0 asks for a draft
// before the board opens (refused), keeps one flag as a draft when the board opens, and the computers answer on
// their own, and seat 0 moves on after each reveal, until the game finishes. The first four records are step 3 (two and three seats); the last two are
// steps 1 and 5.
// GOLDEN_WRITE=flag-memory pnpm vitest run packages/engine/test/games/flag-memory.record.test.ts
const id = 'flag-memory';
const seed = 20261207;

const table = (bots: number, botDifficulty: 'easy' | 'hard'): SeatInfo[] => [
  { name: 'seat0', bot: false },
  ...Array.from({ length: bots }, (_, index) => ({
    name: `seat${String(index + 1)}`,
    bot: true,
    botDifficulty,
  })),
];

interface Quiz {
  sample: string[];
}
interface Game {
  stage: string;
  round: number;
  quiz: Quiz[];
  roundLimit: number;
}

function script(draft = true) {
  let drafted = -1;
  return (state: unknown, index: number): GoldenScriptInput | null => {
    if (index === 0) return { kind: 'create' };
    if (index === 1) return { kind: 'act', seat: 0, action: { request: 'golden-probe' } };
    const game = state as Game;
    if (game.stage === 'finished') return null;
    const view = engine.view(game as Parameters<typeof engine.view>[0], 0) as {
      puzzle?: { phase?: string };
    };
    if (draft && view.puzzle?.phase === 'choose' && drafted !== game.round) {
      drafted = game.round;
      const pick = game.quiz[game.round]?.sample[0];
      return { kind: 'act', seat: 0, action: { request: 'draft', value: [pick] } };
    }
    if (game.stage === 'reveal') return { kind: 'act', seat: 0, action: { request: 'next' } };
    return { kind: 'advance' };
  };
}

describe.skipIf(process.env.GOLDEN_WRITE !== id)('record flag-memory', () => {
  it('writes the fixture', () => {
    const records = (
      [
        [1, 'easy', 'normal'],
        [1, 'hard', 'normal'],
        [2, 'easy', 'normal'],
        [2, 'hard', 'normal'],
        [1, 'easy', '1'],
        [1, 'easy', '5'],
      ] as const
    ).map(([bots, botDifficulty, difficulty]) =>
      recordGolden({
        engine: asRecorded(engine),
        id,
        options: { seed, rounds: 3, difficulty, botDifficulty },
        seed,
        seats: table(bots, botDifficulty),
        actSeat: 0,
        script: script(),
      }),
    );
    // Two people who never answer tie at the fewest hits, so the match plays its extra round.
    const tie = recordGolden({
      engine: asRecorded(engine),
      id,
      options: { seed, rounds: 3, difficulty: 'normal', botDifficulty: 'easy' },
      seed,
      seats: [
        { name: 'seat0', bot: false },
        { name: 'seat1', bot: false },
      ],
      actSeat: 0,
      script: script(false),
    });
    writeGolden(id, [...records, tie]);
  });
});
