import { describe, expect, it } from 'vitest';
import {
  aspectOf,
  controlOf,
  counterText,
  cropRects,
  markNear,
  moveCursor,
  placeOnBoard,
  pressAt,
  tapToPermille,
  toFraction,
} from './spot-model.ts';
import type { SpotView, Window } from './spot-model.ts';

// The decisions of Spot the Difference's screen (T237): the atlas crop that draws the shown part, where a tap lands on
// the picture, which X a tap takes off, the cursor's 5% steps and the changed places on the board, from small windows.

const atlas = { width: 1280, height: 3840 };
const window3x2: Window = { col: 1, row: 2, cols: 3, rows: 2 };
const states = Array.from({ length: 16 }, (_, index) => index % 3);

describe('cropRects', () => {
  it('crops each region from its own state layer of the atlas', () => {
    const crops = cropRects(window3x2, states, atlas, { width: 600, height: 400 });
    expect(crops).toHaveLength(6);
    // The first region is column 1, row 2 of the picture: region 9, state 0; layers are 1280 tall.
    expect(crops[0]).toMatchObject({ sx: 320, sy: 640, sw: 320, sh: 320 });
    // Region 10 is in state 1, which starts one layer down.
    expect(crops[1]).toMatchObject({ sx: 640, sy: 1280 + 640 });
    // Region 13 (row 3, column 1) is in state 1.
    expect(crops[3]).toMatchObject({ sx: 320, sy: 1280 + 960 });
  });

  it('shares every edge, so no seam or hairline shows between regions', () => {
    // A size that does not divide evenly by the columns.
    const canvas = { width: 601, height: 403 };
    const crops = cropRects({ col: 0, row: 0, cols: 4, rows: 3 }, states, atlas, canvas);
    for (const crop of crops) {
      const right = crops.find((other) => other.dy === crop.dy && other.dx === crop.dx + crop.dw);
      const below = crops.find((other) => other.dx === crop.dx && other.dy === crop.dy + crop.dh);
      if (crop.dx + crop.dw < canvas.width) expect(right).toBeDefined();
      if (crop.dy + crop.dh < canvas.height) expect(below).toBeDefined();
    }
    const area = crops.reduce((sum, crop) => sum + crop.dw * crop.dh, 0);
    expect(area).toBe(canvas.width * canvas.height);
    expect(Math.max(...crops.map((crop) => crop.dx + crop.dw))).toBe(canvas.width);
    expect(Math.max(...crops.map((crop) => crop.dy + crop.dh))).toBe(canvas.height);
  });
});

describe('tapToPermille', () => {
  it('converts a tap to per mille of the full picture', () => {
    // The window starts at column 1 (250‰) and spans 3 regions (750‰) over 300 px.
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
    expect(aspectOf({ col: 0, row: 0, cols: 3, rows: 2 })).toBe(1.5);
    expect(aspectOf({ col: 1, row: 1, cols: 4, rows: 4 })).toBe(1);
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
