import { describe, it } from 'vitest';
import engine, { type EitherState } from '../../src/games/branch-choice.ts';
import type { MemoryHandsState } from '../../src/games/memory-hands.ts';
import { recordGolden, writeGolden, type GoldenScriptInput } from '../golden-record.ts';
import { asRecorded, goldenRecords } from './replay.ts';

// Re-records packages/engine/test/golden/branch-choice.json.gz from the current engine (T209, after Memory Poker's
// look time and card count moved with the step). Each match plays the inputs of the record it replaces at their
// recorded times until Memory Poker starts. The stage then plays by state, as the memory-hands record does: seat 0
// names the last opponent it may, marks cards A and B and locks them. The old times would fall inside the longer look.
// GOLDEN_WRITE=branch-choice pnpm vitest run packages/engine/test/games/branch-choice.record.test.ts
const id = 'branch-choice';

describe.skipIf(process.env.GOLDEN_WRITE !== id)('record branch-choice', () => {
  it('writes the fixture', () => {
    const records = goldenRecords(id).map((record) => {
      const pokerAt = record.steps.findIndex((step) => {
        const view = step.views['0'] as { phase?: string } | undefined;
        return view?.phase === 'poker';
      });
      const named = new Set<number>();
      return recordGolden({
        engine: asRecorded(engine),
        id,
        options: record.options,
        seed: record.seed,
        seats: record.seats,
        actSeat: record.actSeat,
        maxSteps: record.steps.length + 100,
        script: (state, index): GoldenScriptInput | null => {
          const game = state as EitherState | undefined;
          if (game?.phase === 'finished') return null;
          const child = game?.child;
          if (game?.phase === 'poker' && child) {
            const poker = child.state as MemoryHandsState;
            const mine = `p${String(child.members.indexOf(0))}`;
            const key = poker.turn;
            if (poker.phase === 'pick' && poker.challenger === mine && !named.has(key)) {
              named.add(key);
              return {
                kind: 'act',
                seat: 0,
                action: { type: 'name', target: poker.options?.at(-1) },
              };
            }
            if (
              poker.phase === 'mark' &&
              poker.duel?.includes(mine) &&
              !poker.locked?.includes(mine)
            ) {
              const marks = poker.marks?.[mine] ?? [];
              if (marks.length < 2) {
                return { kind: 'act', seat: 0, action: { type: 'mark', index: marks.length } };
              }
              return { kind: 'act', seat: 0, action: { type: 'lock' } };
            }
            return { kind: 'advance' };
          }
          // Past the Poker stage nothing is left for the seat to do.
          if (pokerAt >= 0 && index > pokerAt) return { kind: 'advance' };
          const step = record.steps[index];
          if (!step) return null;
          return step.input.kind === 'create' ? step.input : { ...step.input, at: step.now };
        },
      });
    });
    writeGolden(id, records);
  });
});
