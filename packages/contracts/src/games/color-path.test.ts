/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as game from './color-path.ts';

// The views of the engine's golden records (every phase, every viewer) are the evidence of what the engine sends.
const fixture = JSON.parse(
  gunzipSync(
    readFileSync(new URL('../../../engine/test/golden/color-path.json.gz', import.meta.url)),
  ).toString('utf8'),
) as { records: { steps: { views: Record<string, unknown> }[] }[] };

describe('color-path views', () => {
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
    expect(game.action.safeParse({ type: 'lead', first: true }).success).toBe(true);
    expect(game.action.safeParse({ type: 'place', color: 0, cell: 3 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'challenge' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'trace-color', color: 0 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'trace', cell: 8 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'end-trace' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'undo' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'erase', color: 0 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'concede' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'golden-probe' }).success).toBe(false);
  });
});
