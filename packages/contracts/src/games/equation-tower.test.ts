/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as game from './equation-tower.ts';

// The views of the engine's golden records (every phase, every viewer) are the evidence of what the engine sends.
const fixture = JSON.parse(
  gunzipSync(
    readFileSync(new URL('../../../engine/test/golden/equation-tower.json.gz', import.meta.url)),
  ).toString('utf8'),
) as { records: { steps: { views: Record<string, unknown> }[] }[] };

describe('equation-tower views', () => {
  it('parse for every viewer of the recorded matches', () => {
    let parsed = 0;
    for (const record of fixture.records) {
      for (const step of record.steps) {
        for (const view of Object.values(step.views)) {
          expect(game.view.safeParse(view).error).toBeUndefined();
          parsed += 1;
        }
      }
    }
    expect(parsed).toBeGreaterThan(0);
  });

  it('accepts the moves and refuses an unknown one', () => {
    expect(game.action.safeParse({ type: 'buzz' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'skip' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'limit', limit: 5 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'select', from: 0, count: 2 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'reverse' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'place', to: 1 }).success).toBe(true);
    expect(
      game.action.safeParse({ type: 'stack', from: 0, to: 1, count: 1, flip: false }).success,
    ).toBe(true);
    expect(game.action.safeParse({ type: 'pass' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'golden-probe' }).success).toBe(false);
  });
});
