import { loadEngine, type Viewer } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import * as secretCode from './secret-code.ts';

// Plays a table of computer seats to the end and checks every view against the game's schema.
async function viewsOf(botDifficulty: 'beginner' | 'expert', seed: number, seats: number) {
  const engine = await loadEngine('secret-code');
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

describe('secret-code views', () => {
  it.each(['beginner', 'expert'] as const)(
    'parse in every phase of a %s all-computer match',
    async (level) => {
      const views = await viewsOf(level, 7, 3);
      for (const view of views) expect(secretCode.view.safeParse(view).error).toBeUndefined();
      const phases = new Set(views.map((view) => (view as { phase: string }).phase));
      expect(phases.has('deduce') && phases.has('pause') && phases.has('finished')).toBe(true);
    },
  );

  it('accepts the moves and refuses an unknown one or a missing card', () => {
    expect(secretCode.action.safeParse({ type: 'buzz' }).success).toBe(true);
    expect(secretCode.action.safeParse({ type: 'place', card: 'C', index: 2 }).success).toBe(true);
    expect(secretCode.action.safeParse({ type: 'say', value: 'ABCD' }).success).toBe(true);
    expect(secretCode.action.safeParse({ type: 'pick' }).success).toBe(false);
    expect(secretCode.action.safeParse({ type: 'other' }).success).toBe(false);
  });
});
