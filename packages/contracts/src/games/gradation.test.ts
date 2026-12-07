/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as game from './gradation.ts';

// The views of the engine's golden records (every phase, every viewer) are the evidence of what the engine sends.
const fixture = JSON.parse(
  gunzipSync(
    readFileSync(new URL('../../../engine/test/golden/gradation.json.gz', import.meta.url)),
  ).toString('utf8'),
) as { records: { steps: { views: Record<string, unknown> }[] }[] };

describe('gradation views', () => {
  it('parse in every phase of the recorded matches', () => {
    const phases = new Set<string>();
    for (const record of fixture.records) {
      for (const step of record.steps) {
        for (const view of Object.values(step.views)) {
          expect(game.view.safeParse(view).error).toBeUndefined();
          phases.add((view as { phase: string }).phase);
        }
      }
    }
    expect([...phases].sort()).toEqual(['finished', 'play-cup', 'reveal-cups', 'set-cups']);
  });

  it('accepts the moves and refuses an unknown one', () => {
    expect(game.action.safeParse({ type: 'add', value: 3 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'remove' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'lock' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'cup', index: 2 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'other' }).success).toBe(false);
  });
});
