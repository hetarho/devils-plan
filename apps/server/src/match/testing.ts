import type { Timer, TimerClock } from './clock.ts';

// A hand-driven clock for tests: time moves only by `advance`, which fires due timers in time order
// with the clock set to each timer's own time.

export interface ManualTimerClock extends TimerClock {
  advance(ms: number): void;
  /** How many timers are armed and not yet fired or cleared. */
  pending(): number;
}

interface Entry {
  at: number;
  order: number;
  fire: () => void;
}

export function manualTimerClock(start: number): ManualTimerClock {
  let time = start;
  let order = 0;
  const armed = new Map<Timer, Entry>();

  function next(until: number): [Timer, Entry] | undefined {
    let found: [Timer, Entry] | undefined;
    for (const pair of armed) {
      const [, entry] = pair;
      if (entry.at > until) continue;
      if (
        !found ||
        entry.at < found[1].at ||
        (entry.at === found[1].at && entry.order < found[1].order)
      )
        found = pair;
    }
    return found;
  }

  return {
    now: () => time,
    setTimer(at, fire) {
      const timer = {};
      armed.set(timer, { at, order: order++, fire });
      return timer;
    },
    clearTimer(timer) {
      armed.delete(timer);
    },
    advance(ms) {
      const until = time + ms;
      for (let due = next(until); due; due = next(until)) {
        const [timer, entry] = due;
        armed.delete(timer);
        time = Math.max(time, entry.at);
        entry.fire();
      }
      time = until;
    },
    pending: () => armed.size,
  };
}
