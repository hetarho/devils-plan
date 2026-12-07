import { loadEngine, type GameId, type Viewer } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import * as cubeCount from './cube-count.ts';
import * as flagMemory from './flag-memory.ts';
import { observationView } from './observation.ts';

// Plays a table of computer seats and a host to the end and checks every phase's views against the game's schema.
async function viewsOf(id: GameId, seats: number, rounds: number) {
  const engine = await loadEngine(id);
  const table = Array.from({ length: seats }, (_, seat) => ({
    name: `seat${String(seat)}`,
    bot: seat > 0,
  }));
  let now = Date.UTC(2026, 11, 7);
  let step = engine.create({ difficulty: 'hard', botDifficulty: 'expert', rounds }, 7, table, now);
  const views: { stage: string; puzzle: { phase?: string } }[] = [];
  for (let guard = 0; guard < 400; guard += 1) {
    for (const viewer of [0, seats - 1, 'spectator'] as Viewer[]) {
      views.push(engine.view(step.state, viewer) as (typeof views)[number]);
    }
    const stage = (step.state as { stage: string }).stage;
    if (stage === 'finished') break;
    if (stage === 'reveal') {
      const moved = engine.act(step.state, 0, { request: 'next' }, now);
      if ('reason' in moved) throw new Error(moved.reason);
      step = moved;
      continue;
    }
    if (step.deadline === null) break;
    now = step.deadline;
    step = engine.advance(step.state, now);
  }
  return views;
}

describe('observation room views', () => {
  it.each([
    ['cube-count', 3, 2, cubeCount.view, ['question', 'countdown', 'finished']],
    ['flag-memory', 3, 2, flagMemory.view, ['question', 'reveal', 'finished']],
  ] as const)('%s views parse in every stage', async (id, seats, rounds, schema, stages) => {
    const views = await viewsOf(id, seats, rounds);
    for (const view of views) {
      expect(observationView.safeParse(view).error).toBeUndefined();
      expect(schema.safeParse(view.puzzle).error).toBeUndefined();
    }
    expect(new Set(views.map((view) => view.stage))).toEqual(new Set(stages));
  });

  it('shows the flag board in its observe, choose and result phases', async () => {
    const phases = (await viewsOf('flag-memory', 2, 1)).map((view) => view.puzzle.phase);
    expect(new Set(phases)).toEqual(new Set(['observe', 'choose', 'result']));
  });

  it('accept the moves a seat sends and refuse malformed ones', () => {
    expect(cubeCount.action.safeParse({ request: 'answer', value: 31 }).success).toBe(true);
    expect(cubeCount.action.safeParse({ request: 'answer', value: 'x' }).success).toBe(false);
    expect(flagMemory.action.safeParse({ request: 'draft', value: ['kr', 'jp'] }).success).toBe(
      true,
    );
    expect(flagMemory.action.safeParse({ request: 'draft', value: 3 }).success).toBe(false);
    expect(flagMemory.action.safeParse({ request: 'next' }).success).toBe(true);
  });
});
