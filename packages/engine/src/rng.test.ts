import { describe, expect, it } from 'vitest';
import fixture from '../test/fixtures/rng.json' with { type: 'json' };
import { createRng, int, pick, shuffle, type RngState } from './rng.ts';

// rng.json holds the legacy randomSource (games/toolkit.mjs) results for the same calls and seeds.
type Call = (typeof fixture.calls)[number];

const run = (rng: RngState, call: Call): unknown => {
  const [first, second] = call.args;
  if (call.fn === 'int') return int(rng, first as number, second as number);
  if (call.fn === 'pick') return pick(rng, first as unknown[]);
  return shuffle(rng, first as unknown[]);
};

const expected = (seed: number): unknown[] =>
  (fixture.sequences as Record<string, unknown[]>)[String(seed)] ?? [];

describe('rng', () => {
  it.each(fixture.seeds)('reproduces the legacy sequence for seed %i', (seed) => {
    const rng = createRng(seed);
    expect(fixture.calls.map((call) => run(rng, call))).toEqual(expected(seed));
  });

  it.each(fixture.seeds)('continues the same sequence after JSON for seed %i', (seed) => {
    const half = Math.floor(fixture.calls.length / 2);
    const rng = createRng(seed);
    const before = fixture.calls.slice(0, half).map((call) => run(rng, call));
    const restored = JSON.parse(JSON.stringify({ rng })) as { rng: RngState };
    const after = fixture.calls.slice(half).map((call) => run(restored.rng, call));
    expect([...before, ...after]).toEqual(expected(seed));
  });

  it('refuses to pick from an empty list', () => {
    expect(() => pick(createRng(1), [])).toThrow(RangeError);
  });
});
