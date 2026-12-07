import { loadEngine, type Viewer } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import * as shelf from './shelf.ts';

// Plays a table of computer seats to the end and checks every view against the game's schema.
async function viewsOf(seats: number) {
  const engine = await loadEngine('shelf');
  const table = Array.from({ length: seats }, (_, seat) => ({
    name: `seat${String(seat)}`,
    bot: true,
  }));
  let now = Date.UTC(2026, 11, 7);
  let step = engine.create({ difficulty: 'normal', botDifficulty: 'normal' }, 11, table, now);
  const views: unknown[] = [];
  for (let guard = 0; guard < 5000; guard += 1) {
    for (const viewer of [0, seats - 1, 'spectator'] as Viewer[]) {
      views.push(engine.view(step.state, viewer));
    }
    if (step.deadline === null) break;
    now = step.deadline;
    step = engine.advance(step.state, now);
  }
  return views;
}

describe('shelf views', () => {
  it.each([2, 3])('parse in every phase of a %s-seat match', async (seats) => {
    const views = await viewsOf(seats);
    for (const view of views) expect(shelf.view.safeParse(view).error).toBeUndefined();
    const phases = new Set(views.map((view) => (view as { phase: string }).phase));
    expect(phases).toEqual(new Set(['select', 'reveal', 'place', 'finished']));
  });

  it('accepts the moves a seat sends and refuses malformed ones', () => {
    for (const move of [
      { action: 'select', weight: 3, tint: 1 },
      { action: 'pass' },
      { action: 'place', stack: 2 },
    ]) {
      expect(shelf.action.safeParse(move).success).toBe(true);
    }
    for (const move of [
      { action: 'place', stack: 3 },
      { action: 'select', weight: 7, tint: 0 },
    ]) {
      expect(shelf.action.safeParse(move).success).toBe(false);
    }
  });
});
