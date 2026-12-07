import { loadEngine, type Viewer } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import * as circuit from './circuit.ts';

// Plays a table of computer seats to the end and checks every view against the game's schema.
async function viewsOf(seats: number) {
  const engine = await loadEngine('circuit');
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

describe('circuit views', () => {
  it.each([2, 6])('parse until the tiles open at a %s-seat table', async (seats) => {
    const views = await viewsOf(seats);
    for (const view of views) expect(circuit.view.safeParse(view).error).toBeUndefined();
    expect((views.at(-1) as { result: unknown }).result).not.toBeNull();
  });

  it('accepts a turn and refuses one without a tool', () => {
    expect(circuit.action.safeParse({ tool: 'swap', tile: 1, amount: 2 }).success).toBe(true);
    expect(circuit.action.safeParse({ tile: 1 }).success).toBe(false);
  });
});
