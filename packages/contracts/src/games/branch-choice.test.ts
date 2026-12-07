/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as either from './branch-choice.ts';

interface Step {
  input: { kind: string; action?: unknown };
  views: Record<string, unknown>;
}

// Every view and every sent move of the legacy-recorded match parses (the fixture is read, not imported: ARCH-6).
const file = new URL('../../../engine/test/golden/branch-choice.json.gz', import.meta.url);
const { records } = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as {
  records: { steps: Step[] }[];
};
const steps = records.flatMap((record) => record.steps);

describe('branch-choice contract', () => {
  it('parses every recorded view', () => {
    for (const step of steps) {
      for (const view of Object.values(step.views)) {
        expect(either.view.safeParse(view).error).toBeUndefined();
      }
    }
    const phases = new Set(steps.map((step) => (step.views.spectator as { phase: string }).phase));
    expect(phases).toEqual(
      new Set(['vote', 'cubes', 'rectangles', 'garden', 'poker', 'token', 'finished']),
    );
  });

  it('parses every recorded move before Memory Poker except the unknown probe', () => {
    const refused = steps
      .filter(
        (step) =>
          step.input.kind === 'act' &&
          (step.views.spectator as { phase: string }).phase !== 'poker',
      )
      .map((step) => step.input.action)
      .filter((move) => !either.action.safeParse(move).success);
    expect(refused).toEqual(records.map(() => ({ type: 'golden-probe' })));
  });

  it('refuses a third option and a cube count past 250', () => {
    expect(either.action.safeParse({ type: 'vote', choice: 2 }).success).toBe(false);
    expect(either.action.safeParse({ type: 'count', value: 251 }).success).toBe(false);
    expect(either.action.safeParse({ type: 'token', target: null }).success).toBe(true);
  });
});
