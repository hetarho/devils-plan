import { loadEngine, type Viewer } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import * as linkAuction from './link-auction.ts';

// Plays a table of computer seats to the end and checks every view against the game's schema.
async function viewsOf(botDifficulty: 'beginner' | 'expert', seed: number) {
  const engine = await loadEngine('link-auction');
  const table = [0, 1].map((seat) => ({ name: `seat${String(seat)}`, bot: true }));
  let now = Date.UTC(2026, 11, 7);
  let step = engine.create({ difficulty: 'normal', botDifficulty }, seed, table, now);
  const views: unknown[] = [];
  for (let guard = 0; guard < 2000; guard += 1) {
    for (const viewer of [0, 1, 'spectator'] as Viewer[])
      views.push(engine.view(step.state, viewer));
    if (step.deadline === null) break;
    now = step.deadline;
    step = engine.advance(step.state, now);
  }
  return views;
}

describe('link-auction views', () => {
  it.each(['beginner', 'expert'] as const)(
    'parse in every phase of a %s all-computer match',
    async (level) => {
      const views = await viewsOf(level, 7);
      for (const view of views) expect(linkAuction.view.safeParse(view).error).toBeUndefined();
      const phases = new Set(views.map((view) => (view as { phase: string }).phase));
      expect(phases).toEqual(new Set(['target', 'bid', 'finished']));
    },
  );

  it('accepts a target and a bid and refuses a bid without three coins', () => {
    expect(linkAuction.action.safeParse({ action: 'target', start: 0, end: 2 }).success).toBe(true);
    expect(linkAuction.action.safeParse({ action: 'bid', coins: [1, 2, 3] }).success).toBe(true);
    expect(linkAuction.action.safeParse({ action: 'bid', coins: [1, 2] }).success).toBe(false);
    expect(linkAuction.action.safeParse({ action: 'bid', coins: [0, 2, 3] }).success).toBe(false);
  });
});
