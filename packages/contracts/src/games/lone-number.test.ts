import { loadEngine } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import * as game from './lone-number.ts';

const seats = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ name: `자리${String(index)}`, bot: index > 0 }));

describe('lone-number views', () => {
  it('parse for every viewer through a whole match', async () => {
    const engine = await loadEngine('lone-number');
    let step = engine.create({}, 3, seats(4), 0);
    let now = 0;
    let parsed = 0;
    while (step.deadline !== null) {
      for (const viewer of [0, 1, 'spectator'] as const) {
        expect(game.view.safeParse(engine.view(step.state, viewer)).error).toBeUndefined();
        parsed += 1;
      }
      now = step.deadline;
      step = engine.advance(step.state, now);
    }
    expect(parsed).toBeGreaterThan(30);
    expect(game.view.safeParse(engine.view(step.state, 'spectator')).success).toBe(true);
  });

  it('accepts the two moves and refuses an unknown one', () => {
    expect(game.action.safeParse({ type: 'putOut', left: 2, right: 5 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'keep', card: 5 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'golden-probe' }).success).toBe(false);
  });
});
