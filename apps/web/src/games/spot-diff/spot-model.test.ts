import { describe, expect, it } from 'vitest';
import type { SpotLayerScene } from '@archive/engine';
import {
  aspectOf,
  controlOf,
  counterText,
  drawList,
  markNear,
  moveCursor,
  placeOnBoard,
  pressAt,
  tapToPermille,
  toFraction,
} from './spot-model.ts';
import type { SpotView, Window } from './spot-model.ts';

// The decisions of Spot the Difference's screen (T237, T316): the draw list that composites the shown part of a layered
// scene, where a tap lands on the picture, which X a tap takes off, the cursor's 5% steps and the changed places on the
// board, from small windows and a small scene.

// The window ¾ wide and ½ high, starting at 250‰ across and 500‰ down.
const window3x2: Window = { x: 250, y: 500, w: 750, h: 500 };

/** A 1000 px scene, so a picture pixel is one per mille: three things given out of z order. */
const state = (frame: [number, number, number, number], at: [number, number]) => ({ frame, at });
const scene: SpotLayerScene = {
  id: 'tiny',
  title: '작은 마당',
  image: '/assets/spot/layers/tiny.webp',
  size: 1000,
  background: [0, 0, 1000, 1000],
  things: [
    {
      thing: 'front',
      z: 30,
      states: [state([0, 1000, 100, 50], [600, 700]), state([100, 1000, 100, 50], [600, 700])],
      kinds: ['colour'],
      places: {},
      open: {},
    },
    {
      thing: 'back',
      z: 10,
      states: [state([200, 1000, 80, 80], [300, 550]), state([280, 1000, 80, 80], [300, 550])],
      kinds: ['thing'],
      places: {},
      open: {},
    },
    {
      thing: 'edge',
      z: 20,
      states: [state([400, 1000, 200, 100], [150, 900]), state([600, 1000, 200, 100], [150, 900])],
      kinds: ['detail'],
      places: {},
      open: {},
    },
  ],
};

describe('drawList', () => {
  const canvas = { width: 1500, height: 1000 };

  it('crops the background to the window and fills the canvas with it', () => {
    const [background] = drawList(scene, window3x2, [1, 1, 1], canvas);
    expect(background).toEqual({
      sx: 250,
      sy: 500,
      sw: 750,
      sh: 500,
      dx: 0,
      dy: 0,
      dw: 1500,
      dh: 1000,
    });
  });

  it('draws every thing not gone in its state, lowest z first, offset by the window and scaled', () => {
    const crops = drawList(scene, window3x2, [2, 1, 1], canvas);
    expect(crops).toHaveLength(4);
    // back (z 10) in state 1, then edge (z 20), then front (z 30) in state 2.
    expect(crops.slice(1).map((crop) => crop.sx)).toEqual([200, 400, 100]);
    // back sits at (300, 550): 50‰ and 50‰ into the window, two canvas pixels a per mille.
    expect(crops[1]).toEqual({
      sx: 200,
      sy: 1000,
      sw: 80,
      sh: 80,
      dx: 100,
      dy: 100,
      dw: 160,
      dh: 160,
    });
    // edge starts left of the window and is drawn whole; the canvas clips it.
    expect(crops[2]).toMatchObject({ dx: -200, dy: 800, dw: 400, dh: 200 });
  });

  it('leaves out a gone thing and keeps the others in order', () => {
    const crops = drawList(scene, window3x2, [0, 2, 1], canvas);
    expect(crops.slice(1).map((crop) => crop.sx)).toEqual([280, 400]);
  });

  it('scales a picture of another size by its pixels per per mille', () => {
    const big = { ...scene, size: 2000, background: [0, 0, 2000, 2000] as const };
    const [background, back] = drawList(big, { x: 0, y: 0, w: 1000, h: 1000 }, [0, 1, 0], {
      width: 500,
      height: 500,
    });
    expect(background).toMatchObject({ sw: 2000, sh: 2000, dw: 500, dh: 500 });
    expect(back).toMatchObject({ dx: 75, dy: 137.5, dw: 20, dh: 20 });
  });
});

describe('tapToPermille', () => {
  it('converts a tap to per mille of the full picture', () => {
    // The window starts at 250‰ and spans 750‰ over 300 px.
    expect(tapToPermille(window3x2, 150, 100, { width: 300, height: 200 })).toEqual({
      x: 250 + 375,
      y: 500 + 250,
    });
  });

  it('keeps the corner taps inside the shown part', () => {
    expect(tapToPermille(window3x2, 0, 0, { width: 300, height: 200 })).toEqual({ x: 250, y: 500 });
    expect(tapToPermille(window3x2, 300, 200, { width: 300, height: 200 })).toEqual({
      x: 999,
      y: 999,
    });
  });

  it('keeps a tap inside a window that stops short of the picture’s edges', () => {
    const inner: Window = { x: 100, y: 200, w: 750, h: 500 };
    const board = { width: 300, height: 200 };
    expect(tapToPermille(inner, 0, 0, board)).toEqual({ x: 100, y: 200 });
    expect(tapToPermille(inner, 300, 200, board)).toEqual({ x: 849, y: 699 });
  });

  it('round-trips through the board fraction', () => {
    const mark = tapToPermille(window3x2, 90, 60, { width: 300, height: 200 });
    const at = toFraction(window3x2, mark);
    expect(at.fx).toBeCloseTo(0.3, 2);
    expect(at.fy).toBeCloseTo(0.3, 2);
  });
});

describe('pressAt', () => {
  const board = { width: 300, height: 200 };
  const marks = [tapToPermille(window3x2, 150, 100, board)];

  it('places an X centred on the tap', () => {
    expect(pressAt(window3x2, [], 5, { fx: 0.5, fy: 0.5 }, board)).toEqual({
      kind: 'place',
      mark: { x: 625, y: 750 },
    });
  });

  it('takes off the X a tap lands on, even when the marks are full', () => {
    expect(pressAt(window3x2, marks, 1, { fx: 0.51, fy: 0.5 }, board)).toEqual({
      kind: 'remove',
      index: 0,
    });
  });

  it('refuses a new X beyond the limit', () => {
    expect(pressAt(window3x2, marks, 1, { fx: 0.1, fy: 0.1 }, board)).toEqual({
      kind: 'full',
      limit: 1,
    });
  });

  it('picks the nearest X when two lie within reach', () => {
    const near = [
      { x: 620, y: 750 },
      { x: 640, y: 750 },
    ];
    expect(markNear(window3x2, near, { fx: 0.52, fy: 0.5 }, board)).toBe(1);
    expect(markNear(window3x2, near, { fx: 0.9, fy: 0.9 }, board)).toBe(-1);
  });
});

describe('moveCursor', () => {
  it('moves in 5% steps and stays on the board', () => {
    expect(moveCursor({ fx: 0.5, fy: 0.5 }, 'ArrowRight')).toEqual({ fx: 0.55, fy: 0.5 });
    expect(moveCursor({ fx: 0.5, fy: 0.5 }, 'ArrowUp')).toEqual({ fx: 0.5, fy: 0.45 });
    expect(moveCursor({ fx: 0.98, fy: 0 }, 'ArrowRight')).toEqual({ fx: 1, fy: 0 });
    expect(moveCursor({ fx: 0, fy: 0 }, 'ArrowUp')).toEqual({ fx: 0, fy: 0 });
  });

  it('leaves the cursor for other keys', () => {
    const cursor = { fx: 0.5, fy: 0.5 };
    expect(moveCursor(cursor, 'a')).toBe(cursor);
  });
});

describe('the board and the words', () => {
  it('fixes the aspect from the shown part', () => {
    expect(aspectOf({ x: 0, y: 0, w: 750, h: 500 })).toBe(1.5);
    expect(aspectOf({ x: 100, y: 0, w: 750, h: 750 })).toBe(1);
    expect(aspectOf({ x: 0, y: 250, w: 1000, h: 750 })).toBeCloseTo(1.333, 3);
    expect(aspectOf({ x: 0, y: 0, w: 1000, h: 1000 })).toBe(1);
  });

  it('places a changed place on the board as shares of its sides', () => {
    const at = placeOnBoard(window3x2, [250, 500, 75, 50]);
    expect(at).toEqual({ left: 0, top: 0, width: 0.1, height: 0.1 });
  });

  it('reads the X counter and the offered control', () => {
    expect(counterText(3, 5)).toBe('X 3/5');
    const view = {
      groups: [{ label: '내 표식', controls: [{ label: '표식 고정', action: { type: 'lock' } }] }],
    } as unknown as SpotView;
    expect(controlOf(view)).toEqual({ label: '표식 고정', type: 'lock' });
    expect(controlOf({ groups: [] } as unknown as SpotView)).toBeUndefined();
  });
});
