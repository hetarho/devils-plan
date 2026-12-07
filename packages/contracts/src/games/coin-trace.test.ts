import { loadEngine, type Viewer } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import * as coinTrace from './coin-trace.ts';

// Plays a table of computer seats to the end and checks every view against the game's schema.
async function viewsOf(botDifficulty: 'beginner' | 'expert', seed: number, seats: number) {
  const engine = await loadEngine('coin-trace');
  const table = Array.from({ length: seats }, (_, seat) => ({
    name: `seat${String(seat)}`,
    bot: true,
  }));
  let now = Date.UTC(2026, 11, 7);
  let step = engine.create({ difficulty: 'normal', botDifficulty }, seed, table, now);
  const views: unknown[] = [];
  for (let guard = 0; guard < 4000; guard += 1) {
    for (const viewer of [0, 'spectator'] as Viewer[]) views.push(engine.view(step.state, viewer));
    if (step.deadline === null) break;
    now = step.deadline;
    step = engine.advance(step.state, now);
  }
  return views;
}

describe('coin-trace views', () => {
  it.each(['beginner', 'expert'] as const)(
    'parse in every phase of a %s all-computer match',
    async (level) => {
      const views = await viewsOf(level, 7, 3);
      for (const view of views) expect(coinTrace.view.safeParse(view).error).toBeUndefined();
      const phases = new Set(views.map((view) => (view as { phase: string }).phase));
      expect(phases.has('deposit') && phases.has('claim') && phases.has('challenge')).toBe(true);
    },
  );

  it('accepts the moves and refuses an unknown one or a missing seat', () => {
    expect(coinTrace.action.safeParse({ type: 'vote' }).success).toBe(true);
    expect(coinTrace.action.safeParse({ type: 'coin', index: 0, delta: 1 }).success).toBe(true);
    expect(coinTrace.action.safeParse({ type: 'pass', to: 'p1' }).success).toBe(true);
    expect(coinTrace.action.safeParse({ type: 'claim', value: 3 }).success).toBe(true);
    expect(coinTrace.action.safeParse({ type: 'pass' }).success).toBe(false);
    expect(coinTrace.action.safeParse({ type: 'other' }).success).toBe(false);
  });
});
