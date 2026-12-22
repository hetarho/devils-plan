import { describe, expect, it } from 'vitest';
import { MIN_ZOOM, nextZoom, settleZoom } from './stage-fit.ts';

// A table that is drawn smaller keeps its words at their size on screen (DESIGN-21), so part of it does not shrink.

/** Settles a table and returns every zoom it was drawn with. */
function drawings(stage: number, height: (zoom: number) => number) {
  const drawn: number[] = [];
  const zoom = settleZoom(stage, (next) => {
    drawn.push(next);
    return height(next);
  });
  expect(drawn.at(-1)).toBe(zoom);
  // Every step is smaller than the one before, so the table cannot swing between two sizes.
  expect(drawn).toEqual([...new Set(drawn)].sort((a, b) => b - a));
  expect(drawn.length).toBeLessThanOrEqual(5);
  return drawn;
}

describe('the zoom of a picture table', () => {
  it('stays whole where the table fits', () => {
    expect(drawings(500, () => 500)).toEqual([1]);
  });

  it('takes one step where everything shrinks', () => {
    expect(drawings(450, (zoom) => 500 * zoom)).toEqual([1, 0.89]);
  });

  it('settles where the words keep their size and the pictures shrink', () => {
    for (const words of [100, 250, 400]) {
      for (const pictures of [150, 300, 450]) {
        for (const stage of [390, 460, 560]) {
          const height = (zoom: number) => words + pictures * zoom;
          const zoom = drawings(stage, height).at(-1) ?? 0;
          if (zoom > MIN_ZOOM) {
            expect(height(zoom)).toBeLessThanOrEqual(stage + 1);
            // It gives away no more than a few hundredths.
            if (zoom < 1) expect(height(zoom + 0.04)).toBeGreaterThan(stage);
          } else expect(height(MIN_ZOOM + 0.04)).toBeGreaterThan(stage);
        }
      }
    }
  });

  it('settles at the floor where the content grows as the zoom falls', () => {
    const height = (zoom: number) => 520 / zoom;
    expect(nextZoom(0.9, 500, height(0.9), { zoom: 1, content: height(1) })).toBe(MIN_ZOOM);
    expect(drawings(500, height).at(-1)).toBe(MIN_ZOOM);
    expect(drawings(500, (zoom) => (zoom === 1 ? 520 : 900)).at(-1)).toBe(MIN_ZOOM);
  });

  it('settles where a line wraps on the way down', () => {
    const height = (zoom: number) => 300 + 300 * zoom + (zoom < 0.9 ? 18 : 0);
    const zoom = drawings(540, height).at(-1) ?? 0;
    expect(height(zoom)).toBeLessThanOrEqual(541);
  });
});
