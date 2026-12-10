/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '@archive/engine';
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

  it('keeps the table of a live engine view, in every phase and for a spectator', async () => {
    const engine = await loadEngine('gradation');
    const seats = [0, 1, 2].map((index) => ({ name: `seat${String(index)}`, bot: false }));
    let state = engine.create({}, 7, seats, 0).state;
    const tables = new Set<string>();
    for (const viewer of [0, 1, 2, 'spectator'] as const) {
      const live = engine.view(state, viewer);
      const parsed = game.view.parse(JSON.parse(JSON.stringify(live)));
      expect(parsed.table).toEqual((live as { table: unknown }).table);
      tables.add(parsed.phase);
    }
    for (let now = 1; tables.size < 3 && now < 400; now += 1) {
      state = engine.advance(state, now * 10000).state;
      const parsed = game.view.parse(JSON.parse(JSON.stringify(engine.view(state, 'spectator'))));
      expect(parsed.table?.phase).toBe(parsed.phase);
      tables.add(parsed.phase);
    }
    expect(tables.size).toBeGreaterThanOrEqual(2);
  });

  it('accepts the moves and refuses an unknown one', () => {
    expect(game.action.safeParse({ type: 'add', value: 3 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'remove' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'lock' }).success).toBe(true);
    expect(game.action.safeParse({ type: 'cup', index: 2 }).success).toBe(true);
    expect(game.action.safeParse({ type: 'other' }).success).toBe(false);
  });
});
