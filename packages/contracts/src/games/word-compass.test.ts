/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as wordCompass from './word-compass.ts';

// The views of the engine's golden records (every phase, every viewer) are the evidence of what the engine sends.
const fixture = JSON.parse(
  gunzipSync(
    readFileSync(new URL('../../../engine/test/golden/word-compass.json.gz', import.meta.url)),
  ).toString('utf8'),
) as { records: { steps: { views: Record<string, unknown> }[] }[] };

describe('word-compass views', () => {
  it('parse in every phase of the recorded matches', () => {
    const phases = new Set<string>();
    for (const record of fixture.records) {
      for (const step of record.steps) {
        for (const view of Object.values(step.views)) {
          expect(wordCompass.view.safeParse(view).error).toBeUndefined();
          phases.add((view as { phase: string }).phase);
        }
      }
    }
    expect([...phases].sort()).toEqual([
      'choose',
      'envelopes',
      'finished',
      'guesses',
      'hints',
      'scored',
    ]);
  });

  it('accepts the moves and refuses an unknown one or a missing index', () => {
    expect(wordCompass.action.safeParse({ type: 'envelope', index: 2 }).success).toBe(true);
    expect(wordCompass.action.safeParse({ type: 'hint', value: '나무' }).success).toBe(true);
    expect(wordCompass.action.safeParse({ type: 'use-piece' }).success).toBe(true);
    expect(wordCompass.action.safeParse({ type: 'envelope' }).success).toBe(false);
    expect(wordCompass.action.safeParse({ type: 'other' }).success).toBe(false);
  });
});
