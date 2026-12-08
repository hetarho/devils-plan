/// <reference types="node" />
// Records a golden replay from the current engine (GAMES-10): a scripted match is played through the engine and
// every step's acceptance, every seat's and the spectator's view and the result are captured in the fixture's
// `GoldenStep` shape, so `expectGolden` replays the record.
//
// How to record a game (a game task that changes what step 3 deals does this, after raising ENGINE_VERSION):
//   1. Beside the game's golden test, write `<game>.record.test.ts` with a script that plays the match through the
//      game's public actions only. Record two shapes like the current ones: 3 seats with easy bots, and 4 or more
//      seats with hard bots.
//   2. Guard it with `GOLDEN_WRITE=<id>` and skip it otherwise, so a normal run never rewrites a fixture:
//        const id = 'flag-memory';
//        describe.skipIf(process.env.GOLDEN_WRITE !== id)('record flag-memory', () => {
//          it('writes the fixture', () => {
//            writeGolden(id, [recordGolden({ engine: asRecorded(engine), id, options, seed, seats, actSeat: 0, script })]);
//          });
//        });
//   3. Run `GOLDEN_WRITE=flag-memory pnpm vitest run packages/engine/test/games/flag-memory.record.test.ts`,
//      then keep the game's golden test, which now reproduces the new fixture.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import type { AnyEngine, Millis, SeatInfo, Viewer } from '../src/types.ts';
import { isRejection } from '../src/types.ts';
import type { GoldenInput, GoldenRecord, GoldenStep } from './golden.ts';

/** The clock of the recorded matches; the existing fixtures start here. */
export const GOLDEN_START: Millis = 1796601600000;

/** A script gives up after this many steps, so a broken one cannot run forever. */
export const GOLDEN_MAX_STEPS = 500;

/**
 * What a script asks for next. `act` runs at the current time, `advance` at the engine's next wake time, `create`
 * at `startAt`. `at` sets the time of an `act` or `advance` explicitly, for a play later than the last step or a
 * wake the engine does not schedule itself.
 */
export type GoldenScriptInput = GoldenInput & { at?: Millis };

export interface RecordGoldenOptions {
  /** The engine as the replay will see it; wrap it with `asRecorded` when the result is `state.result`. */
  engine: AnyEngine;
  id: string;
  options: unknown;
  seed: number;
  seats: SeatInfo[];
  /** The seat driven through `act`. */
  actSeat: number;
  /** The next input given the current state and the number of steps so far, or null to stop. */
  script: (state: unknown, stepIndex: number) => GoldenScriptInput | null;
  startAt?: Millis;
  maxSteps?: number;
}

const plain = (value: unknown): unknown =>
  value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as unknown);

// The result as the replay reads it: the engine's `result()`, else the state's own `result`.
const resultOf = (engine: AnyEngine, state: unknown): unknown => {
  const reader = (engine as { result?: (state: unknown) => unknown }).result;
  if (reader) return reader(state);
  return (state as { result?: unknown } | null)?.result ?? null;
};

/** Plays the script through the engine and returns the record `expectGolden` reproduces. */
export function recordGolden(config: RecordGoldenOptions): GoldenRecord {
  const { engine, id, options, seed, seats, actSeat, script } = config;
  const maxSteps = config.maxSteps ?? GOLDEN_MAX_STEPS;
  const viewers: Viewer[] = [...seats.keys(), 'spectator'];
  const steps: GoldenStep[] = [];
  let state: unknown;
  let now = config.startAt ?? GOLDEN_START;
  let deadline: Millis | null = null;
  let created = false;

  for (;;) {
    const next = script(state, steps.length);
    if (next === null) break;
    if (steps.length >= maxSteps) {
      throw new Error(`${id} script did not stop within ${String(maxSteps)} steps`);
    }
    let accepted: true | string | undefined;
    if (next.kind === 'create') {
      if (created) throw new Error(`${id} script created the match twice`);
      const made = engine.create(options, seed, seats, now);
      state = made.state;
      deadline = made.deadline;
      created = true;
    } else {
      if (!created) throw new Error(`${id} script played before it created the match`);
      if (next.kind === 'advance') {
        const wake = next.at ?? deadline;
        if (wake === null) throw new Error(`${id} script advanced with nothing scheduled`);
        now = Math.max(now, wake);
        const stepped = engine.advance(state, now);
        state = stepped.state;
        deadline = stepped.deadline;
      } else {
        now = next.at ?? now;
        const outcome = engine.act(state, next.seat, next.action, now);
        accepted = isRejection(outcome) ? outcome.reason : true;
        if (!isRejection(outcome)) {
          state = outcome.state;
          deadline = outcome.deadline;
        }
      }
    }
    const input: GoldenInput =
      next.kind === 'create'
        ? { kind: 'create' }
        : next.kind === 'advance'
          ? { kind: 'advance' }
          : { kind: 'act', seat: next.seat, action: next.action };
    const views: Record<string, unknown> = {};
    for (const viewer of viewers) views[String(viewer)] = plain(engine.view(state, viewer));
    const step: GoldenStep = { now, input, views, result: plain(resultOf(engine, state)) };
    if (accepted !== undefined) step.accepted = accepted;
    steps.push(step);
  }
  return { id, options: plain(options), seed, seats: plain(seats) as SeatInfo[], actSeat, steps };
}

/**
 * Writes `packages/engine/test/golden/<id>.json.gz` in the fixture format: `{ id, records }`, gzipped JSON.
 * `dir` overrides the folder, for a test.
 */
export function writeGolden(
  id: string,
  records: GoldenRecord[],
  dir = fileURLToPath(new URL('./golden/', import.meta.url)),
): string {
  const file = `${dir.replace(/\/$/, '')}/${id}.json.gz`;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, gzipSync(JSON.stringify({ id, records })));
  return file;
}
