import { describe, expect, it } from 'vitest';
import {
  BENCH,
  benchFit,
  feedbackOf,
  fitPose,
  handlePoint,
  keyChange,
  pieceName,
  previewPose,
  snap,
} from './symmetric-model.ts';
import type { BenchPiece, Pt, SymmetricView } from './symmetric-model.ts';

// The decisions of Symmetry Puzzle's screen (T174): keeping a piece on the bench, the snap aid that settles a released
// piece against a neighbour, what a key does and the words of the line above the bench, from small hand-made benches.

const square: Pt[] = [
  [0, 0],
  [40, 0],
  [40, 40],
  [0, 40],
];
const piece = (index: number, x: number, y: number, angle = 0): BenchPiece => ({
  piece: index,
  outline: square,
  x,
  y,
  angle,
});

describe('fitPose', () => {
  it('moves a piece back inside the bench and normalizes the angle', () => {
    const fitted = fitPose({ outline: square, x: -50, y: 900, angle: -90 });
    expect(fitted.angle).toBe(270);
    expect(fitted.x).toBeGreaterThanOrEqual(0);
    expect(fitted.y).toBeLessThanOrEqual(BENCH.height);
  });
});

describe('snap', () => {
  it('settles a piece released near a neighbour edge to edge, with the edge to mark', () => {
    // The neighbour's right edge is x = 140; the moving square's left edge lies 5 away from it.
    const pieces = [piece(0, 100, 100), piece(1, 145, 102)];
    const placed = snap(pieces, 1);
    expect(placed.x).toBeCloseTo(140, 6);
    expect(placed.y).toBeCloseTo(100, 6);
    expect(placed.mark?.kind).toBe('edge');
  });

  it('settles a piece corner to corner when only a corner is in reach', () => {
    const pieces = [piece(0, 100, 100), piece(1, 146, 146)];
    const placed = snap(pieces, 1);
    expect(placed.mark?.kind).toBe('corner');
    expect(placed.x).toBeCloseTo(140, 6);
    expect(placed.y).toBeCloseTo(140, 6);
  });

  it('keeps a piece far from every neighbour where it is, with no mark', () => {
    const placed = snap([piece(0, 20, 20), piece(1, 300, 250)], 1);
    expect(placed).toEqual({ x: 300, y: 250, angle: 0 });
  });

  it('does not align when the aid is off', () => {
    const pieces = [piece(0, 100, 100), piece(1, 145, 102)];
    expect(previewPose(pieces, 1, { x: 145 }, false)).toEqual({ x: 145, y: 102, angle: 0 });
  });
});

describe('keyChange', () => {
  const at = { x: 100, y: 100, angle: 30 };
  it('moves by a step, or a fine step with Shift, and turns with Q and E', () => {
    expect(keyChange('ArrowRight', at, { fine: false, portrait: false })).toEqual({
      x: 112,
      y: 100,
    });
    expect(keyChange('ArrowLeft', at, { fine: true, portrait: false })).toEqual({ x: 99, y: 100 });
    expect(keyChange('q', at, { fine: false, portrait: false })).toEqual({ angle: 15 });
    expect(keyChange('E', at, { fine: true, portrait: false })).toEqual({ angle: 31 });
  });
  it('moves along the screen when the bench is drawn turned a quarter', () => {
    expect(keyChange('ArrowRight', at, { fine: false, portrait: true })).toEqual({ x: 100, y: 88 });
    expect(keyChange('ArrowDown', at, { fine: false, portrait: true })).toEqual({ x: 112, y: 100 });
  });
  it('only selects on Enter and Space, and ignores other keys', () => {
    expect(keyChange('Enter', at, { fine: false, portrait: false })).toEqual({});
    expect(keyChange(' ', at, { fine: false, portrait: false })).toEqual({});
    expect(keyChange('x', at, { fine: false, portrait: false })).toBeUndefined();
  });
});

describe('words and handle', () => {
  const view = (help: string | string[] | undefined): SymmetricView => ({
    title: '대칭 퍼즐',
    phase: 'work',
    turn: 't',
    rules: '규칙',
    ...(help === undefined ? {} : { help }),
  });
  it('shows the way to play while the help only repeats the rules, else the seat message', () => {
    expect(feedbackOf(view('규칙'))).toBe('조각을 끌어 옮기고 둥근 손잡이로 돌리세요.');
    expect(feedbackOf(view(undefined))).toBe('조각을 끌어 옮기고 둥근 손잡이로 돌리세요.');
    expect(feedbackOf(view('버저를 눌렀지만 아직 대칭이 아니에요.'))).toBe(
      '버저를 눌렀지만 아직 대칭이 아니에요.',
    );
  });
  it('names a piece by its colour and number', () => {
    expect(pieceName('파랑', 0)).toBe('파랑 조각 1');
  });
  it('keeps the turn handle on the bench', () => {
    const [x, y] = handlePoint(piece(0, 5, 5), { x: 5, y: 5, angle: 0 });
    expect(x).toBeGreaterThanOrEqual(14);
    expect(y).toBeGreaterThanOrEqual(14);
  });
});

describe('bench fit', () => {
  const bench = { width: 480, height: 390 };
  it('turns the bench in a tall room and counts the units of a screen pixel', () => {
    expect(benchFit({ width: 240, height: 195 }, bench)).toEqual({ portrait: false, units: 2 });
    expect(benchFit({ width: 195, height: 240 }, bench)).toEqual({ portrait: true, units: 2 });
    // The tighter side decides.
    expect(benchFit({ width: 960, height: 195 }, bench).units).toBe(2);
    expect(benchFit({ width: 0, height: 0 }, bench).units).toBe(1);
  });
});
