/// <reference types="node" />
// Replays a golden record from the legacy engines against a port (ARCH-13): every step's acceptance,
// every viewer's view and the result must match. The first difference names the step, viewer and path.

import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import type { AnyEngine, Millis, SeatInfo, Viewer } from '../src/types.ts';
import { isRejection } from '../src/types.ts';

export type GoldenInput =
  { kind: 'create' } | { kind: 'act'; seat: number; action: unknown } | { kind: 'advance' };

export interface GoldenStep {
  now: Millis;
  input: GoldenInput;
  /** true when accepted, else the rejection reason (acts only). */
  accepted?: true | string;
  /** Views keyed by seat index or 'spectator'. */
  views: Record<string, unknown>;
  result: unknown;
}

export interface GoldenRecord {
  id: string;
  options: unknown;
  seed: number;
  seats: SeatInfo[];
  /** The seat driven through `act`. */
  actSeat: number;
  steps: GoldenStep[];
}

export interface GoldenDifference {
  step: number;
  viewer: string;
  path: string;
  expected: unknown;
  actual: unknown;
}

/** Reads a `<id>.json.gz` fixture. */
export const loadGolden = (file: string): GoldenRecord =>
  JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as GoldenRecord;

const viewerOf = (key: string): Viewer => (key === 'spectator' ? 'spectator' : Number(key));

const plain = (value: unknown): unknown =>
  value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as unknown);

const describe = (value: unknown): string => {
  const text = JSON.stringify(value) as string | undefined;
  return text === undefined ? 'undefined' : text.length > 120 ? `${text.slice(0, 117)}...` : text;
};

/** The first path where two plain values differ, or null. */
export function diffPath(expected: unknown, actual: unknown, path = '$'): string | null {
  if (Object.is(expected, actual)) return null;
  if (
    typeof expected !== 'object' ||
    typeof actual !== 'object' ||
    expected === null ||
    actual === null ||
    Array.isArray(expected) !== Array.isArray(actual)
  ) {
    return path;
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    for (let index = 0; index < Math.max(expected.length, actual.length); index += 1) {
      const found = diffPath(expected[index], actual[index], `${path}[${String(index)}]`);
      if (found) return found;
    }
    return null;
  }
  const left = expected as Record<string, unknown>;
  const right = actual as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
  for (const key of keys) {
    const found = diffPath(left[key], right[key], `${path}.${key}`);
    if (found) return found;
  }
  return null;
}

const resultOf = (engine: AnyEngine, state: unknown): unknown => {
  const reader = (engine as { result?: (state: unknown) => unknown }).result;
  if (reader) return reader(state);
  return (state as { result?: unknown } | null)?.result ?? null;
};

const pick = (value: unknown, path: string): unknown => {
  let current: unknown = value;
  for (const part of path.replace(/^\$/, '').match(/\.[^.[]+|\[\d+\]/g) ?? []) {
    if (current === null || typeof current !== 'object') return undefined;
    const key = part.startsWith('[') ? Number(part.slice(1, -1)) : part.slice(1);
    current = (current as Record<string | number, unknown>)[key];
  }
  return current;
};

/** Replays the record and returns its first difference, or null when the port reproduces it. */
export function firstGoldenDifference(
  engine: AnyEngine,
  record: GoldenRecord,
): GoldenDifference | null {
  let state: unknown;
  for (const [index, step] of record.steps.entries()) {
    const compare = (viewer: string, expected: unknown, actual: unknown) => {
      const path = diffPath(expected, plain(actual));
      return path === null
        ? null
        : {
            step: index,
            viewer,
            path,
            expected: pick(expected, path),
            actual: pick(plain(actual), path),
          };
    };
    const { input } = step;
    if (input.kind === 'create') {
      state = engine.create(record.options, record.seed, record.seats, step.now).state;
    } else if (input.kind === 'advance') {
      state = engine.advance(state, step.now).state;
    } else {
      const outcome = engine.act(state, input.seat, input.action, step.now);
      const accepted = isRejection(outcome) ? outcome.reason : true;
      const found = compare('accepted', step.accepted, accepted);
      if (found) return found;
      if (!isRejection(outcome)) state = outcome.state;
    }
    for (const [key, expected] of Object.entries(step.views)) {
      const found = compare(key, expected, engine.view(state, viewerOf(key)));
      if (found) return found;
    }
    const found = compare('result', step.result, resultOf(engine, state));
    if (found) return found;
  }
  return null;
}

/** Throws with the first differing step, viewer and path when the port does not reproduce the record. */
export function expectGolden(engine: AnyEngine, record: GoldenRecord): void {
  const difference = firstGoldenDifference(engine, record);
  if (!difference) return;
  const { step, viewer, path, expected, actual } = difference;
  throw new Error(
    `${record.id} golden step ${String(step)} viewer ${viewer} at ${path}: expected ${describe(expected)}, got ${describe(actual)}`,
  );
}
