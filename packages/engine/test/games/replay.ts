/// <reference types="node" />
// Helpers for the per-game golden replays (ARCH-13): the fixture's records, the engine as the recorder saw it,
// a copy that round-trips its state through JSON on every call, and the state at a recorded step.

import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import type { AnyEngine, GameEngine } from '../../src/types.ts';
import { isRejection } from '../../src/types.ts';
import type { GoldenRecord } from '../golden.ts';
import type { GoldenScriptInput } from '../golden-record.ts';

/** Every record of `packages/engine/test/golden/<id>.json.gz`. */
export function goldenRecords(id: string): GoldenRecord[] {
  const file = new URL(`../golden/${id}.json.gz`, import.meta.url);
  const fixture = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as {
    records: GoldenRecord[];
  };
  return fixture.records;
}

export const recordName = (record: GoldenRecord): string =>
  `${String(record.seats.length)} seats, bots ${record.seats.find((seat) => seat.bot)?.botDifficulty ?? '-'}`;

/**
 * The engine whose result is the legacy `state.result`, keyed by seat id as the recorder stored it; the
 * engine's own `result()` gives the room the same values by seat index.
 */
export const asRecorded = <S, A, V, O>(engine: GameEngine<S, A, V, O>): AnyEngine =>
  ({ ...engine, result: (state: { result?: unknown }) => state.result ?? null }) as AnyEngine;

/** The value, failing the test when it is missing. */
export function defined<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing fixture value');
  return value;
}

const throughJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The engine with every incoming state serialized and parsed first, as a restored room would hand it. */
export function roundTripping(engine: AnyEngine): AnyEngine {
  return {
    ...engine,
    act: (state, seat, action, now) => engine.act(throughJson(state), seat, action, now),
    advance: (state, now) => engine.advance(throughJson(state), now),
    leave: (state, seat, now) => engine.leave(throughJson(state), seat, now),
    view: (state, viewer) => engine.view(throughJson(state), viewer),
  };
}

/** A recording script that plays the record's own inputs, each act and advance at its recorded time, then stops. */
export const scriptOf =
  (record: GoldenRecord) =>
  (_state: unknown, stepIndex: number): GoldenScriptInput | null => {
    const step = record.steps[stepIndex];
    if (!step) return null;
    return step.input.kind === 'create' ? step.input : { ...step.input, at: step.now };
  };

/** The state after replaying the record's steps up to and including `last`. */
export function stateAt(engine: AnyEngine, record: GoldenRecord, last: number): unknown {
  let state: unknown;
  for (const step of record.steps.slice(0, last + 1)) {
    const { input } = step;
    if (input.kind === 'create') {
      state = engine.create(record.options, record.seed, record.seats, step.now).state;
    } else if (input.kind === 'advance') state = engine.advance(state, step.now).state;
    else {
      const outcome = engine.act(state, input.seat, input.action, step.now);
      if (!isRejection(outcome)) state = outcome.state;
    }
  }
  return state;
}

/**
 * The engine whose views lack the listed keys, for a golden record made before the view gained them. Only the
 * comparison drops them; the keys themselves are checked by their own tests.
 */
export function withoutView(engine: AnyEngine, keys: readonly string[]): AnyEngine {
  return {
    ...engine,
    view: (state, viewer) => {
      const view = engine.view(state, viewer) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(view).filter(([key]) => !keys.includes(key)));
    },
  };
}
