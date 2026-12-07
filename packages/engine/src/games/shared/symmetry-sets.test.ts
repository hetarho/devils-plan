import { describe, expect, it } from 'vitest';
import fixture from '../../../test/fixtures/shared/symmetry-sets.json' with { type: 'json' };
import { SET_RULES, SYMMETRY_SETS } from './symmetry-sets.ts';

// symmetry-sets.json holds the legacy SET_RULES and SYMMETRY_SETS (games/matches/symmetry-sets.mjs).
describe('symmetry sets', () => {
  it('keeps the legacy set rules', () => {
    expect(SET_RULES).toEqual(fixture.rules);
  });

  it('reproduces every legacy set, outline and home placement', () => {
    // Trigonometric functions can differ in the last few floating-point digits across platforms.
    const closeTo = (coordinate: number): unknown => expect.closeTo(coordinate, 10);
    const expected = Object.fromEntries(
      Object.entries(fixture.sets).map(([color, sets]) => [
        color,
        sets.map(({ id, pieces }) => ({
          id,
          pieces: pieces.map(({ outline, home }) => ({
            outline: outline.map((point) => point.map(closeTo)),
            home: {
              x: closeTo(home.x),
              y: closeTo(home.y),
              angle: closeTo(home.angle),
            },
          })),
        })),
      ]),
    );
    expect(SYMMETRY_SETS).toEqual(expected);
  });

  it('holds three variants of the set size per colour', () => {
    for (const sets of Object.values(SYMMETRY_SETS)) {
      expect(sets).toHaveLength(SET_RULES.variants);
      for (const set of sets) expect(set.pieces).toHaveLength(SET_RULES.pieces);
    }
  });
});
