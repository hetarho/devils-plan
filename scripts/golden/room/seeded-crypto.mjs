// A seeded stand-in for the two node:crypto calls server.mjs makes, so a recorded room is reproducible.
import { randomSource } from "../../../games/toolkit.mjs";

let source = randomSource(0);

/** Restarts the sequence; the recorder calls it before each record. */
export function goldenSeed(seed) {
  source = randomSource(seed);
}

export function randomInt(min, max) {
  const [low, high] = max === undefined ? [0, min] : [min, max];
  return source.int(low, high - 1);
}

export function randomBytes(size) {
  return Buffer.from(Array.from({ length: size }, () => source.int(0, 255)));
}
