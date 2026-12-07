import { loadEngine, type Viewer } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import * as drawLimit from './draw-limit.ts';

// Plays a table of computer seats to the end and checks every view against the game's schema.
async function viewsOf(botDifficulty: 'beginner' | 'expert', seed: number, seats: number) {
  const engine = await loadEngine('draw-limit');
  const table = Array.from({ length: seats }, (_, seat) => ({
    name: `seat${String(seat)}`,
    bot: true,
  }));
  let now = Date.UTC(2026, 11, 7);
  let step = engine.create(
    { difficulty: 'normal', botDifficulty, pieces: [0, 2, 0] },
    seed,
    table,
    now,
  );
  const views: unknown[] = [];
  for (let guard = 0; guard < 4000; guard += 1) {
    for (const viewer of [0, 'spectator'] as Viewer[]) views.push(engine.view(step.state, viewer));
    if (step.deadline === null) break;
    now = step.deadline;
    step = engine.advance(step.state, now);
  }
  return views;
}

describe('draw-limit views', () => {
  it.each(['beginner', 'expert'] as const)(
    'parse in every phase of a %s all-computer match',
    async (level) => {
      const views = await viewsOf(level, 7, 3);
      for (const view of views) expect(drawLimit.view.safeParse(view).error).toBeUndefined();
      const phases = new Set(views.map((view) => (view as { phase: string }).phase));
      expect(phases.has('draw') && phases.has('settle') && phases.has('finished')).toBe(true);
    },
  );

  it('accepts the moves and refuses an unknown one or a missing amount', () => {
    expect(drawLimit.action.safeParse({ type: 'reveal', index: 2 }).success).toBe(true);
    expect(drawLimit.action.safeParse({ type: 'raise', amount: 3 }).success).toBe(true);
    expect(drawLimit.action.safeParse({ type: 'hit' }).success).toBe(true);
    expect(drawLimit.action.safeParse({ type: 'reveal', index: 3 }).success).toBe(false);
    expect(drawLimit.action.safeParse({ type: 'raise' }).success).toBe(false);
  });
});
