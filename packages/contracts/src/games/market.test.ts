import { loadEngine, type Viewer } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import * as market from './market.ts';

// Plays a table of computer seats to the end and checks every view against the game's schema.
async function viewsOf(botDifficulty: 'beginner' | 'expert', seed: number) {
  const engine = await loadEngine('market');
  const table = [0, 1, 2].map((seat) => ({ name: `seat${String(seat)}`, bot: true }));
  let now = Date.UTC(2026, 11, 7);
  let step = engine.create({ difficulty: 'normal', botDifficulty }, seed, table, now);
  const views: unknown[] = [];
  for (let guard = 0; guard < 2000; guard += 1) {
    if (guard % 20 === 0 || step.deadline === null) {
      for (const viewer of [0, 'spectator'] as Viewer[])
        views.push(engine.view(step.state, viewer));
    }
    if (step.deadline === null) break;
    now = step.deadline;
    step = engine.advance(step.state, now);
  }
  return views;
}

describe('market views', () => {
  it.each(['beginner', 'expert'] as const)(
    'parse in every phase of a %s all-computer match',
    async (level) => {
      const views = await viewsOf(level, 7);
      for (const view of views) expect(market.view.safeParse(view).error).toBeUndefined();
      const phases = new Set(views.map((view) => (view as { phase: string }).phase));
      expect(phases).toEqual(new Set(['trade', 'finished']));
    },
  );

  it('accepts the orders and refuses a quantity of zero or an unknown stock', () => {
    expect(market.action.safeParse({ type: 'ready' }).success).toBe(true);
    expect(market.action.safeParse({ type: 'order', stock: 2, side: 'buy' }).success).toBe(true);
    expect(market.action.safeParse({ type: 'sell', stock: 6, count: 3 }).success).toBe(true);
    expect(market.action.safeParse({ type: 'buy', stock: 6, count: 0 }).success).toBe(false);
    expect(market.action.safeParse({ type: 'buy', stock: 7, count: 1 }).success).toBe(false);
  });
});
