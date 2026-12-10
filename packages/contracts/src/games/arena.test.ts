import { loadEngine, type GameId, type Viewer } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import * as rectSum from './rect-sum.ts';
import * as spotDiff from './spot-diff.ts';

// Plays a table of computer seats to the end and checks every phase's views against the game's schema,
// as the room carries them (with its turn key and round).
async function phasesOf(id: GameId, seats: number) {
  const engine = await loadEngine(id);
  const table = Array.from({ length: seats }, (_, seat) => ({
    name: `seat${String(seat)}`,
    bot: true,
  }));
  let now = Date.UTC(2026, 11, 7);
  let step = engine.create({ difficulty: 'normal', botDifficulty: 'expert' }, 7, table, now);
  const views: unknown[] = [];
  for (let guard = 0; guard < 2000; guard += 1) {
    for (const viewer of [0, seats - 1, 'spectator'] as Viewer[]) {
      views.push({ ...(engine.view(step.state, viewer) as object), turn: 't', round: 0 });
    }
    if (step.deadline === null) break;
    now = step.deadline;
    step = engine.advance(step.state, now);
  }
  return views;
}

describe('arena match views', () => {
  it.each([
    ['rect-sum', 3, rectSum.view, ['teams', 'race', 'guess', 'point', 'finished']],
    ['spot-diff', 3, spotDiff.view, ['observe', 'curtain', 'mark', 'review', 'finished']],
  ] as const)('%s views parse in every phase', async (id, seats, schema, phases) => {
    const views = await phasesOf(id, seats);
    for (const view of views) expect(schema.safeParse(view).error).toBeUndefined();
    expect(new Set(views.map((view) => (view as { phase: string }).phase))).toEqual(
      new Set(phases),
    );
  });

  it('carries Spot the Difference’s free window and one state per thing of the layered scene', async () => {
    const views = (await phasesOf('spot-diff', 3)).map((view) => spotDiff.view.parse(view));
    const shown = views.filter((view) => view.spot.states !== null);
    expect(shown.length).toBeGreaterThan(0);
    for (const { spot } of views) {
      expect(Object.keys(spot.window).sort()).toEqual(['h', 'w', 'x', 'y']);
      expect(spot.window.x + spot.window.w).toBeLessThanOrEqual(1000);
      expect(spot.window.y + spot.window.h).toBeLessThanOrEqual(1000);
      expect(spot.image).toBe(`/assets/spot/layers/${spot.scene}.webp`);
    }
    expect(views.some((view) => view.spot.states === null)).toBe(true);
    const [first] = shown;
    const grid = {
      ...first,
      spot: { ...first?.spot, window: { col: 0, row: 0, cols: 3, rows: 2 } },
    };
    expect(spotDiff.view.safeParse(grid).success).toBe(false);
    const regions = { ...first, spot: { ...first?.spot, states: Array<number>(16).fill(1) } };
    expect(spotDiff.view.safeParse(regions).success).toBe(false);
  });

  it('accept the moves a seat sends and refuse malformed ones', () => {
    expect(rectSum.action.safeParse({ type: 'join', team: 'solo' }).success).toBe(true);
    expect(rectSum.action.safeParse({ type: 'say', value: null }).success).toBe(true);
    expect(rectSum.action.safeParse({ type: 'say', value: 2501 }).success).toBe(false);
    expect(spotDiff.action.safeParse({ type: 'mark', x: 999, y: 0 }).success).toBe(true);
    expect(spotDiff.action.safeParse({ type: 'mark', x: 1000, y: 0 }).success).toBe(false);
    expect(spotDiff.action.safeParse({ type: 'mark', x: 1.5, y: 0 }).success).toBe(false);
    expect(spotDiff.action.safeParse({ type: 'unmark', index: 0 }).success).toBe(true);
    expect(spotDiff.action.safeParse({ type: 'unmark', index: -1 }).success).toBe(false);
  });
});
