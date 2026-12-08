import { describe, expect, it } from 'vitest';
import { analysePair, regionTile } from '../../art/spot-analyse.ts';
import { SPOT_ART } from '../../src/games/shared/spot-art.ts';

const SIZE = SPOT_ART.regionSize;

function tile(): Uint8ClampedArray {
  return new Uint8ClampedArray(SIZE * SIZE * 4).fill(200);
}

function paint(pixels: Uint8ClampedArray, x: number, y: number, w: number, h: number, value = 40) {
  for (let row = y; row < y + h; row++) {
    for (let col = x; col < x + w; col++)
      pixels.fill(value, (row * SIZE + col) * 4, (row * SIZE + col) * 4 + 3);
  }
}

function withBlocks(...blocks: [number, number, number, number, number?][]): Uint8ClampedArray {
  const pixels = tile();
  for (const [x, y, w, h, value] of blocks) paint(pixels, x, y, w, h, value);
  return pixels;
}

describe('spot analyse', () => {
  it('returns the box of one blob inside the interior', () => {
    expect(analysePair(tile(), withBlocks([100, 120, 40, 30]))).toEqual({
      ok: true,
      box: { x: 100, y: 120, w: 40, h: 30 },
    });
  });

  it('reports no difference for equal tiles and for changes within the threshold', () => {
    expect(analysePair(tile(), tile())).toEqual({ ok: false, reason: 'none' });
    expect(
      analysePair(tile(), withBlocks([100, 100, 40, 40, 200 - SPOT_ART.diffThreshold])),
    ).toEqual({
      ok: false,
      reason: 'none',
    });
    expect(
      analysePair(tile(), withBlocks([100, 100, 40, 40, 200 - SPOT_ART.diffThreshold - 1])).ok,
    ).toBe(true);
  });

  it('reports several blobs when they lie farther apart than the merge gap', () => {
    const gap = SPOT_ART.mergeGap;
    // The first block's last column is 89; a column `gap` away still merges, one more does not.
    expect(analysePair(tile(), withBlocks([60, 60, 30, 30], [90 + gap, 60, 30, 30]))).toEqual({
      ok: false,
      reason: 'several',
    });
    expect(analysePair(tile(), withBlocks([60, 60, 30, 30], [89 + gap, 60, 30, 30])).ok).toBe(true);
  });

  it('reports a difference that touches the border band', () => {
    const band = SPOT_ART.borderBand;
    expect(analysePair(tile(), withBlocks([band - 1, 100, 40, 40]))).toEqual({
      ok: false,
      reason: 'border',
    });
    expect(analysePair(tile(), withBlocks([100, SIZE - band, 40, 10]))).toEqual({
      ok: false,
      reason: 'border',
    });
    expect(analysePair(tile(), withBlocks([band, band, 40, 40])).ok).toBe(true);
    expect(analysePair(tile(), withBlocks([SIZE - band - 40, SIZE - band - 40, 40, 40])).ok).toBe(
      true,
    );
  });

  it('reports a blob that is too small or too large', () => {
    const area = SIZE * SIZE;
    expect(analysePair(tile(), withBlocks([100, 100, 10, 10]))).toEqual({
      ok: false,
      reason: 'small',
    });
    expect((22 * 24) / area).toBeGreaterThanOrEqual(SPOT_ART.minBlob);
    expect(analysePair(tile(), withBlocks([100, 100, 22, 24])).ok).toBe(true);
    expect(analysePair(tile(), withBlocks([20, 20, 161, 160]))).toEqual({
      ok: false,
      reason: 'large',
    });
    expect((161 * 160) / area).toBeGreaterThan(SPOT_ART.maxBlob);
    expect(analysePair(tile(), withBlocks([20, 20, 160, 160])).ok).toBe(true);
  });

  it('cuts a region out of a full layer', () => {
    const { layerSize } = SPOT_ART;
    const layer = new Uint8ClampedArray(layerSize * layerSize * 4);
    const at = (x: number, y: number) => (y * layerSize + x) * 4;
    layer[at(SIZE * 2 + 5, SIZE + 7)] = 99;
    expect(regionTile(layer, 1 * 4 + 2)[(7 * SIZE + 5) * 4]).toBe(99);
    expect(regionTile(layer, 0)[(7 * SIZE + 5) * 4]).toBe(0);
  });
});
