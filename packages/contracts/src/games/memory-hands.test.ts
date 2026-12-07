import { loadEngine, type Viewer } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import * as memoryHands from './memory-hands.ts';

// Plays a table of computer seats to the end and checks every view against the game's schema.
async function viewsOf(botDifficulty: 'beginner' | 'expert', seed: number, seats: number) {
  const engine = await loadEngine('memory-hands');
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

describe('memory-hands views', () => {
  it.each(['beginner', 'expert'] as const)(
    'parse in every phase of a %s all-computer match',
    async (level) => {
      const views = await viewsOf(level, 7, 3);
      for (const view of views) expect(memoryHands.view.safeParse(view).error).toBeUndefined();
      const phases = new Set(views.map((view) => (view as { phase: string }).phase));
      expect(phases.has('mode') && phases.has('mark') && phases.has('finished')).toBe(true);
    },
  );

  it('accepts the moves and refuses an unknown one or a missing target', () => {
    expect(memoryHands.action.safeParse({ type: 'mode', value: 'pick' }).success).toBe(true);
    expect(memoryHands.action.safeParse({ type: 'name', target: 'p0' }).success).toBe(true);
    expect(memoryHands.action.safeParse({ type: 'mark', index: 5 }).success).toBe(true);
    expect(memoryHands.action.safeParse({ type: 'lock' }).success).toBe(true);
    expect(memoryHands.action.safeParse({ type: 'mode', value: 'other' }).success).toBe(false);
    expect(memoryHands.action.safeParse({ type: 'name' }).success).toBe(false);
  });
});
