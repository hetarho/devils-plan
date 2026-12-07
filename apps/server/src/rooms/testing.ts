import type { Clock, Ids } from './ports.ts';

// Deterministic stand-ins for the clock and the random IDs, for tests.

export interface ManualClock extends Clock {
  set(time: number): void;
  advance(ms: number): void;
}

export function manualClock(start: number): ManualClock {
  let time = start;
  return {
    now: () => time,
    set: (next) => {
      time = next;
    },
    advance: (ms) => {
      time += ms;
    },
  };
}

/** Counts up room codes from 100000 and numbers player IDs and tokens; `preset` values come first. */
export function sequenceIds(preset: { codes?: string[]; players?: string[] } = {}): Ids {
  const codes = [...(preset.codes ?? [])];
  const players = [...(preset.players ?? [])];
  let code = 100000;
  let player = 0;
  let token = 0;
  return {
    roomCode: () => codes.shift() ?? String(code++),
    playerId: () => players.shift() ?? `p${String(++player).padStart(17, '0')}`,
    seatToken: () => (++token).toString(16).padStart(48, '0'),
  };
}
