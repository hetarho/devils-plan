// The seeded random source of a reference player (GAMES-20): the legacy `randomSource` of games/toolkit.mjs over
// the engine's own RNG, so a reference draws the same sequence from the same seed as before the port.

import { createRng, int, pick, shuffle } from '../src/rng.ts';

export interface Random {
  /** An integer from min to max inclusive. */
  int(min: number, max: number): number;
  pick<T>(values: readonly T[]): T;
  shuffle<T>(values: readonly T[]): T[];
}

export function randomSource(seed: number): Random {
  const rng = createRng(seed);
  return {
    int: (min, max) => int(rng, min, max),
    pick: (values) => pick(rng, values),
    shuffle: (values) => shuffle(rng, values),
  };
}

/** The seat id a table engine gives a seat index in its views (`p<index>`). */
export const seatId = (seat: number): string => `p${String(seat)}`;
