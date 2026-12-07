// Seeded RNG over plain data (ARCH-7). The state is one number, so it survives JSON with the game state,
// and every function reproduces the legacy `randomSource` of games/toolkit.mjs call for call.

export interface RngState {
  value: number;
}

const MODULUS = 4294967296;

export function createRng(seed: number): RngState {
  return { value: seed >>> 0 };
}

function step(rng: RngState): number {
  rng.value = (Math.imul(rng.value, 1664525) + 1013904223) >>> 0;
  return rng.value;
}

/** An integer from min to max inclusive. Advances the state by one step. */
export function int(rng: RngState, min: number, max: number): number {
  return min + Math.floor((step(rng) / MODULUS) * (max - min + 1));
}

/** One element of a non-empty list. Advances the state by one step. */
export function pick<T>(rng: RngState, values: readonly T[]): T {
  const index = int(rng, 0, values.length - 1);
  if (index >= values.length) throw new RangeError('pick from an empty list');
  return values[index] as T;
}

/** A shuffled copy (Fisher–Yates from the end). Advances the state by length − 1 steps. */
export function shuffle<T>(rng: RngState, values: readonly T[]): T[] {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = int(rng, 0, index);
    [result[index], result[other]] = [result[other] as T, result[index] as T];
  }
  return result;
}
