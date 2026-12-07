import { loadEngine, type Viewer } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import * as boundary from './boundary.ts';

// Plays a table of computer seats to the end and checks every view against the game's schema.
async function viewsOf(seats: number) {
  const engine = await loadEngine('boundary');
  const table = Array.from({ length: seats }, (_, seat) => ({
    name: `seat${String(seat)}`,
    bot: true,
  }));
  let now = Date.UTC(2026, 11, 7);
  let step = engine.create({ difficulty: 'normal', botDifficulty: 'beginner' }, 11, table, now);
  const views: unknown[] = [];
  for (let guard = 0; guard < 2000; guard += 1) {
    for (const viewer of [0, seats - 1, 'spectator'] as Viewer[]) {
      views.push(engine.view(step.state, viewer));
    }
    if (step.deadline === null) break;
    now = step.deadline;
    step = engine.advance(step.state, now);
  }
  return views;
}

describe('boundary views', () => {
  it.each([2, 3])('parse in every phase of a %s-seat match', async (seats) => {
    const views = await viewsOf(seats);
    for (const view of views) expect(boundary.view.safeParse(view).error).toBeUndefined();
    const phases = new Set(views.map((view) => (view as { phase: string }).phase));
    expect(phases).toEqual(new Set(['setup', 'move', 'wall', 'finished']));
  });

  it('accepts the moves a seat sends and refuses malformed ones', () => {
    for (const move of [
      { action: 'setup', kind: 'square', cell: 3 },
      { action: 'move', from: 1, to: 2, break: null },
      { action: 'wall', edge: '1:2' },
    ]) {
      expect(boundary.action.safeParse(move).success).toBe(true);
    }
    for (const move of [
      { action: 'setup', cell: 49 },
      { action: 'move', from: 1 },
      { action: 'dance' },
    ]) {
      expect(boundary.action.safeParse(move).success).toBe(false);
    }
  });
});
