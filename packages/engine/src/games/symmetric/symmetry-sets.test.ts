import { describe, expect, it } from 'vitest';
import fixture from '../../../test/fixtures/shared/symmetry-sets.json' with { type: 'json' };
import { required } from '../shared/required.ts';
import { BENCH, judge, placedOutline, type PlacedPiece, type Pt } from './symmetry-rules.ts';
import {
  EASIER_GREEN_SETS,
  SET_RULES,
  SYMMETRY_SETS,
  THREE_PIECE_SETS,
  type SymmetrySet,
} from './symmetry-sets.ts';

// symmetry-sets.json holds the legacy four-piece sets (games/matches/symmetry-sets.mjs) under `sets`, and the
// three-piece sets and easier greens added beside them.
type Fixture = (typeof fixture.sets.blue)[number];

// Trigonometric functions can differ in the last few floating-point digits across platforms.
const closeTo = (coordinate: number): unknown => expect.closeTo(coordinate, 10);
const expected = (sets: readonly Fixture[]): unknown =>
  sets.map(({ id, pieces }) => ({
    id,
    pieces: pieces.map(({ outline, home }) => ({
      outline: outline.map((point) => point.map(closeTo)),
      home: { x: closeTo(home.x), y: closeTo(home.y), angle: closeTo(home.angle) },
    })),
  }));
const byColour = (sets: Record<string, readonly Fixture[]>): unknown =>
  Object.fromEntries(Object.entries(sets).map(([colour, list]) => [colour, expected(list)]));

const library: [string, readonly SymmetrySet[], number][] = [
  ['blue 4', SYMMETRY_SETS.blue, 4],
  ['red 4', SYMMETRY_SETS.red, 4],
  ['green 4', SYMMETRY_SETS.green, 4],
  ['blue 3', THREE_PIECE_SETS.blue, 3],
  ['red 3', THREE_PIECE_SETS.red, 3],
  ['green 3', THREE_PIECE_SETS.green, 3],
  ['easier green 4', EASIER_GREEN_SETS, 4],
];
const everySet = library.flatMap(([, sets]) => sets);

const solved = (set: SymmetrySet): PlacedPiece[] =>
  set.pieces.map(({ outline, home }) => ({ outline, ...home }));
const signedArea = (poly: readonly Pt[]): number =>
  poly.reduce((sum, a, i) => {
    const b = required(poly[(i + 1) % poly.length], 'next point');
    return sum + a[0] * b[1] - b[0] * a[1];
  }, 0) / 2;

/** Each corner's angle and each edge's length, rounded, and the narrowest width across an edge. */
function measures(outline: readonly Pt[]): { angles: number[]; lengths: number[]; width: number } {
  const angles: number[] = [];
  const lengths: number[] = [];
  const widths: number[] = [];
  for (const [i, b] of outline.entries()) {
    const a = required(outline[(i + outline.length - 1) % outline.length], 'previous point');
    const c = required(outline[(i + 1) % outline.length], 'next point');
    const [ux, uy] = [b[0] - a[0], b[1] - a[1]];
    const [vx, vy] = [c[0] - b[0], c[1] - b[1]];
    const length = Math.hypot(ux, uy);
    const turn = (Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy) * 180) / Math.PI;
    angles.push(Math.round((180 - turn) * 100) / 100);
    lengths.push(Math.round(length * 100) / 100);
    const projections = outline.map(([x, y]) => (x * uy - y * ux) / length);
    widths.push(Math.max(...projections) - Math.min(...projections));
  }
  return { angles, lengths, width: Math.min(...widths) };
}
const variety = (set: SymmetrySet): number => {
  const all = set.pieces.map(({ outline }) => measures(outline));
  return new Set(all.flatMap((m) => m.angles)).size + new Set(all.flatMap((m) => m.lengths)).size;
};

describe('symmetry sets', () => {
  it('keeps the set rules', () => {
    expect(SET_RULES).toEqual(fixture.rules);
  });

  it('reproduces every legacy set, outline and home placement', () => {
    expect(SYMMETRY_SETS).toEqual(byColour(fixture.sets));
  });

  it('reproduces the three-piece sets and the easier greens', () => {
    expect(THREE_PIECE_SETS).toEqual(byColour(fixture.threePiece));
    expect(EASIER_GREEN_SETS).toEqual(expected(fixture.easierGreen));
  });

  it('holds three variants of each colour and piece count', () => {
    for (const [, sets, pieces] of library) {
      expect(sets).toHaveLength(SET_RULES.variants);
      expect(SET_RULES.pieces).toContain(pieces);
      for (const set of sets) expect(set.pieces).toHaveLength(pieces);
    }
  });

  it('solves every set by moving and turning its pieces, never flipping one', () => {
    for (const set of everySet) {
      const pieces = solved(set);
      expect(judge(pieces), set.id).toEqual({ ok: true });
      for (const piece of pieces) {
        expect(Math.sign(signedArea(placedOutline(piece))), set.id).toBe(
          Math.sign(signedArea(piece.outline)),
        );
      }
    }
  });

  it('fails the pieces as dealt, each in its own slot', () => {
    for (const set of everySet) {
      for (const angle of [0, 75, 210]) {
        const dealt = set.pieces.map(({ outline }, slot) => ({
          outline,
          x: BENCH.width * (0.25 + (slot % 2) / 2),
          y: BENCH.height * (0.25 + Math.floor(slot / 2) / 2),
          angle: angle + 37 * slot,
        }));
        expect(judge(dealt).ok, set.id).toBe(false);
      }
    }
  });

  it('cuts pieces that fit a dealt slot and are wide enough to hold', () => {
    for (const set of everySet) {
      for (const { outline } of set.pieces) {
        const diameter = Math.max(
          ...outline.flatMap((a) => outline.map((b) => Math.hypot(a[0] - b[0], a[1] - b[1]))),
        );
        expect(diameter, set.id).toBeLessThan(Math.min(BENCH.width, BENCH.height) / 2);
        expect(measures(outline).width, set.id).toBeGreaterThanOrEqual(SET_RULES.minWidth);
      }
    }
  });

  it('never repeats an outline between sets', () => {
    const shapes = everySet.map((set) =>
      set.pieces.map(({ outline }) => JSON.stringify(measures(outline))),
    );
    expect(new Set(shapes.map((pieces) => [...pieces].sort().join('|'))).size).toBe(
      everySet.length,
    );
    const pieces = shapes.flatMap((set) => [...new Set(set)]);
    expect(new Set(pieces).size).toBe(pieces.length);
  });

  it('pairs up the angles of every blue piece', () => {
    for (const set of [...SYMMETRY_SETS.blue, ...THREE_PIECE_SETS.blue]) {
      const angles = set.pieces.map(({ outline }) => measures(outline).angles);
      for (const [i, own] of angles.entries()) {
        const others = angles.filter((_, j) => j !== i).flat();
        for (const a of own) {
          const paired = others.some((b) => Math.abs(b - a) < 0.02 || Math.abs(b + a - 180) < 0.02);
          expect(a === 90 || paired, `${set.id} ${String(a)}`).toBe(true);
        }
      }
    }
  });

  it('gives every green pointed, notched pieces, none of them symmetric alone', () => {
    for (const set of [...SYMMETRY_SETS.green, ...THREE_PIECE_SETS.green, ...EASIER_GREEN_SETS]) {
      const angles = set.pieces.map(({ outline }) => measures(outline).angles);
      expect(
        angles.filter((a) => Math.min(...a) < SET_RULES.pointed).length,
      ).toBeGreaterThanOrEqual(2);
      expect(
        angles.flat().some((a) => a > 180),
        set.id,
      ).toBe(true);
      for (const piece of solved(set)) expect(judge([piece]).ok, set.id).toBe(false);
    }
  });

  it('orders the colours from blue to green by the variety of angles and edges', () => {
    for (const sets of [SYMMETRY_SETS, THREE_PIECE_SETS]) {
      const range = (list: readonly SymmetrySet[]): number[] => list.map(variety);
      expect(Math.max(...range(sets.blue))).toBeLessThan(Math.min(...range(sets.red)));
      expect(Math.max(...range(sets.red))).toBeLessThan(Math.min(...range(sets.green)));
    }
    expect(Math.max(...EASIER_GREEN_SETS.map(variety))).toBeLessThan(
      Math.min(...SYMMETRY_SETS.green.map(variety)),
    );
  });
});
