import { loadEngine, type Viewer } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import * as gems from './gem-exchange.ts';

// Plays a table of computer seats to the end and checks every view against the game's schema.
async function viewsOf(botDifficulty: 'beginner' | 'expert', seed: number, pieces: number[]) {
  const engine = await loadEngine('gem-exchange');
  const table = [0, 1, 2].map((seat) => ({ name: `seat${String(seat)}`, bot: true }));
  let now = Date.UTC(2026, 11, 7);
  let step = engine.create({ difficulty: 'normal', botDifficulty, pieces }, seed, table, now);
  const views: unknown[] = [];
  for (let guard = 0; guard < 2000; guard += 1) {
    for (const viewer of [0, 'spectator'] as Viewer[]) views.push(engine.view(step.state, viewer));
    if (step.deadline === null) break;
    now = step.deadline;
    step = engine.advance(step.state, now);
  }
  return views;
}

describe('gem-exchange views', () => {
  it.each([
    ['beginner', [0, 0, 0]],
    ['expert', [2, 1, 3]],
  ] as const)('parse in every phase of a %s all-computer match', async (level, pieces) => {
    const views = await viewsOf(level, 7, [...pieces]);
    for (const view of views) expect(gems.view.safeParse(view).error).toBeUndefined();
    const phases = new Set(views.map((view) => (view as { phase: string }).phase));
    expect(phases.has('trade') && phases.has('round-end') && phases.has('finished')).toBe(true);
  });

  it('accepts the moves and refuses a bid below zero or an unknown slot', () => {
    expect(gems.action.safeParse({ type: 'confirm' }).success).toBe(true);
    expect(gems.action.safeParse({ type: 'bid', amount: 2 }).success).toBe(true);
    expect(gems.action.safeParse({ type: 'trade-market', position: 3 }).success).toBe(true);
    expect(gems.action.safeParse({ type: 'trade-seat', target: 'p1' }).success).toBe(true);
    expect(gems.action.safeParse({ type: 'bid', amount: -1 }).success).toBe(false);
    expect(gems.action.safeParse({ type: 'inspect', position: 4 }).success).toBe(false);
  });
});
