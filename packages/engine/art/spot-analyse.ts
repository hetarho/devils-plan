// Spot the Difference art check (GAMES-10): finds where two states of one region differ. Pure over pixel arrays;
// spot-build.ts feeds it the decoded layers. Numbers come from SPOT_ART.

import { SPOT_ART, spotRegionRect } from '../src/games/shared/spot-art.ts';

/** RGBA bytes, row by row. */
export type Pixels = Uint8ClampedArray | Uint8Array;

/** A box in pixels of the tile it was found in. */
export interface PixelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type SpotFailure = 'none' | 'several' | 'border' | 'small' | 'large';

export type SpotAnalysis = { ok: true; box: PixelBox } | { ok: false; reason: SpotFailure };

/** The words a per-region report uses for each failure. */
export const SPOT_FAILURE_TEXT: Readonly<Record<SpotFailure, string>> = {
  none: 'no difference',
  several: 'several separate differences',
  border: 'a difference in the border band',
  small: 'the difference is too small',
  large: 'the difference is too large',
};

/** The pixels of region `index` cut out of a full layer of `SPOT_ART.layerSize` pixels square. */
export function regionTile(layer: Pixels, index: number): Uint8ClampedArray {
  const { layerSize } = SPOT_ART;
  const { x, y, size } = spotRegionRect(index);
  const tile = new Uint8ClampedArray(size * size * 4);
  for (let row = 0; row < size; row++) {
    const from = ((y + row) * layerSize + x) * 4;
    tile.set(layer.subarray(from, from + size * 4), row * size * 4);
  }
  return tile;
}

/** Marks the pixels whose colour moves by more than `SPOT_ART.diffThreshold` in any channel. */
function differing(a: Pixels, b: Pixels, size: number): Uint8Array {
  const mask = new Uint8Array(size * size);
  for (let at = 0; at < mask.length; at++) {
    for (let channel = 0; channel < 4; channel++) {
      const i = at * 4 + channel;
      if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > SPOT_ART.diffThreshold) {
        mask[at] = 1;
        break;
      }
    }
  }
  return mask;
}

/** The number of separate places, where marked pixels within `mergeGap` of each other are one place. */
function countPlaces(mask: Uint8Array, size: number): number {
  const gap = SPOT_ART.mergeGap;
  const seen = new Uint8Array(mask.length);
  let places = 0;
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1 || seen[start] === 1) continue;
    places++;
    seen[start] = 1;
    const stack = [start];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      const x = at % size;
      const y = Math.floor(at / size);
      for (let ny = Math.max(0, y - gap); ny <= Math.min(size - 1, y + gap); ny++) {
        for (let nx = Math.max(0, x - gap); nx <= Math.min(size - 1, x + gap); nx++) {
          const next = ny * size + nx;
          if (mask[next] === 1 && seen[next] === 0) {
            seen[next] = 1;
            stack.push(next);
          }
        }
      }
    }
  }
  return places;
}

/**
 * Compares two tiles of one region. One place box when the difference is a single place inside the region's
 * interior and neither too small nor too large; otherwise why it is not.
 */
export function analysePair(
  a: Pixels,
  b: Pixels,
  size: number = SPOT_ART.regionSize,
): SpotAnalysis {
  const mask = differing(a, b, size);
  let minX = size;
  let minY = size;
  let maxX = -1;
  let maxY = -1;
  for (let at = 0; at < mask.length; at++) {
    if (mask[at] !== 1) continue;
    const x = at % size;
    const y = Math.floor(at / size);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  if (maxX < 0) return { ok: false, reason: 'none' };
  const band = SPOT_ART.borderBand;
  if (minX < band || minY < band || maxX >= size - band || maxY >= size - band) {
    return { ok: false, reason: 'border' };
  }
  if (countPlaces(mask, size) > 1) return { ok: false, reason: 'several' };
  const box = { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  const share = (box.w * box.h) / (size * size);
  if (share < SPOT_ART.minBlob) return { ok: false, reason: 'small' };
  if (share > SPOT_ART.maxBlob) return { ok: false, reason: 'large' };
  return { ok: true, box };
}
