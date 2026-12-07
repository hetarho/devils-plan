/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as game from './vault.ts';

// The views of the engine's golden records (every phase, every viewer) are the evidence of what the engine sends.
const fixture = JSON.parse(
  gunzipSync(
    readFileSync(new URL('../../../engine/test/golden/vault.json.gz', import.meta.url)),
  ).toString('utf8'),
) as { records: { steps: { views: Record<string, unknown> }[] }[] };

describe('vault views', () => {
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
    expect(game.action.safeParse({ type: 'inspect', part: 'vanity' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'reach', way: 'topple' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'golden-probe' }).success).toBe(false);
  });
});
