import { describe, it } from 'vitest';
import engine, { type SpotState } from '../../src/games/spot-diff.ts';
import type { SeatInfo } from '../../src/types.ts';
import { recordGolden, writeGolden, type GoldenScriptInput } from '../golden-record.ts';
import { asRecorded } from './replay.ts';

// Records packages/engine/test/golden/spot-diff.json.gz from the current engine (T213, re-recorded by T316 for the
// layered scene). The seat plays one
// well-placed mark and one stray mark per scene, takes a mark back and places another, then lets the marking time run out.
// GOLDEN_WRITE=spot-diff pnpm vitest run packages/engine/test/games/spot-diff.record.test.ts
const id = 'spot-diff';
const seed = 20261207;

const table = (bots: number, botDifficulty: 'easy' | 'hard'): SeatInfo[] => [
  { name: 'seat0', bot: false },
  ...Array.from({ length: bots }, (_, index) => ({
    name: `seat${String(index + 1)}`,
    bot: true,
    botDifficulty,
  })),
];

/** One scene's marking: a mark on the first change, one refused outside the shown part, a stray, take it back, another stray. */
function script() {
  const done = new Set<number>();
  return (state: unknown, index: number): GoldenScriptInput | null => {
    if (index === 0) return { kind: 'create' };
    if (index === 1) return { kind: 'act', seat: 0, action: { type: 'golden-probe' } };
    const game = state as SpotState;
    const seat = game.seats[0];
    if (!seat || game.phase === 'finished') return null;
    if (game.phase === 'observe' && !seat.ready) {
      return { kind: 'act', seat: 0, action: { type: 'ready' } };
    }
    const change = game.changes[0];
    if (game.phase === 'mark' && !seat.locked && change) {
      const { window } = game;
      const stray = (offset: number) => ({ x: window.x + offset, y: window.y + offset });
      const outside = { x: window.x === 0 ? 999 : 0, y: window.y === 0 ? 999 : 0 };
      const hit = {
        x: Math.round(change.box[0] + change.box[2] / 2),
        y: Math.round(change.box[1] + change.box[3] / 2),
      };
      const plan: [number, GoldenScriptInput][] = [
        [1, { kind: 'act', seat: 0, action: { type: 'mark', ...hit } }],
        [2, { kind: 'act', seat: 0, action: { type: 'mark', ...outside } }],
        [3, { kind: 'act', seat: 0, action: { type: 'mark', ...stray(5) } }],
        [4, { kind: 'act', seat: 0, action: { type: 'unmark', index: 1 } }],
        [5, { kind: 'act', seat: 0, action: { type: 'mark', ...stray(40) } }],
      ];
      const key = game.turn * 10;
      const next = plan.find(([order]) => !done.has(key + order));
      if (next) {
        done.add(key + next[0]);
        return next[1];
      }
    }
    return { kind: 'advance' };
  };
}

describe.skipIf(process.env.GOLDEN_WRITE !== id)('record spot-diff', () => {
  it('writes the fixture', () => {
    const records = (
      [
        [1, 'easy'],
        [1, 'hard'],
        [2, 'easy'],
        [2, 'hard'],
      ] as const
    ).map(([bots, botDifficulty]) =>
      recordGolden({
        engine: asRecorded(engine),
        id,
        options: { difficulty: '3', botDifficulty },
        seed,
        seats: table(bots, botDifficulty),
        actSeat: 0,
        script: script(),
      }),
    );
    writeGolden(id, records);
  });
});
