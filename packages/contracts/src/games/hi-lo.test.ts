import { loadEngine } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import * as game from './hi-lo.ts';

const seats = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ name: `자리${String(index)}`, bot: index > 0 }));

describe('hi-lo views', () => {
  it('parse for every viewer through a whole match', async () => {
    const engine = await loadEngine('hi-lo');
    let step = engine.create({}, 3, seats(4), 0);
    let parsed = 0;
    while (step.deadline !== null) {
      for (const viewer of [0, 1, 'spectator'] as const) {
        expect(game.view.safeParse(engine.view(step.state, viewer)).error).toBeUndefined();
        parsed += 1;
      }
      step = engine.advance(step.state, step.deadline);
    }
    expect(parsed).toBeGreaterThan(30);
    expect(game.view.safeParse(engine.view(step.state, 'spectator')).success).toBe(true);
  });

  it('accepts the moves and refuses an unknown one', () => {
    expect(game.action.safeParse({ type: 'raise', to: 3 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'check' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'discard', card: 'p0-plus' }).success).toBe(true);
    expect(
      game.action.safeParse({ type: 'submit', marker: 'high', cards: ['a', 'b'] }).success,
    ).toBe(true);
    expect(
      game.action.safeParse({ type: 'submit', marker: 'swing', high: ['a'], low: ['b'] }).success,
    ).toBe(true);
    expect(game.action.safeParse({ type: 'submit', marker: 'swing', cards: [] }).success).toBe(
      false,
    );
    expect(game.action.safeParse({ type: 'golden-probe' }).success).toBe(false);
  });
});
