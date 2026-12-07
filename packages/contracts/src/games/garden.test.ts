/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as garden from './garden.ts';

interface Step {
  input: { kind: string; action?: unknown };
  views: Record<string, unknown>;
}

// Every view and every sent move of the legacy-recorded stage parses (the fixture is read, not imported: ARCH-6).
const file = new URL('../../../engine/test/golden/garden.json.gz', import.meta.url);
const { records } = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as {
  records: { steps: Step[] }[];
};
const steps = records.flatMap((record) => record.steps);

describe('garden contract', () => {
  it('parses every recorded view', () => {
    for (const step of steps) {
      for (const view of Object.values(step.views)) {
        expect(garden.view.safeParse(view).error).toBeUndefined();
      }
    }
    const phases = new Set(steps.map((step) => (step.views.spectator as { phase: string }).phase));
    expect(phases.size).toBe(9);
  });

  it('parses every recorded move except the unknown probe', () => {
    const moves = steps
      .filter((step) => step.input.kind === 'act')
      .map((step) => step.input.action);
    const refused = moves.filter((move) => !garden.action.safeParse(move).success);
    expect(refused).toEqual(records.map(() => ({ action: 'golden-probe' })));
  });

  it('refuses a rotation past three and a negative share', () => {
    expect(garden.action.safeParse({ action: 'place', x: 1, y: 1, rotation: 4 }).success).toBe(
      false,
    );
    expect(garden.action.safeParse({ action: 'share-offer', points: -1 }).success).toBe(false);
    expect(
      garden.action.safeParse({ action: 'place', x: 1, y: 1, rotation: 3, trim: [1, 2] }).success,
    ).toBe(true);
  });
});
