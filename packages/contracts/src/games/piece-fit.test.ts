/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as game from './piece-fit.ts';

// The views of the engine's golden records (every phase, every viewer) are the evidence of what the engine sends.
const fixture = JSON.parse(
  gunzipSync(
    readFileSync(new URL('../../../engine/test/golden/piece-fit.json.gz', import.meta.url)),
  ).toString('utf8'),
) as { records: { steps: { views: Record<string, unknown> }[] }[] };

describe('piece-fit views', () => {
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
    expect(game.action.safeParse({ type: 'place', set: 0, piece: 1, anchor: 8 }).success).toBe(
      true,
    );
    expect(game.action.safeParse({ type: 'rotate', set: 0, piece: 1 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'panel', set: 0 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'buzz' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'golden-probe' }).success).toBe(false);
  });
});
