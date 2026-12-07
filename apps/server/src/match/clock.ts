import type { Clock } from '../rooms/index.ts';

// The clock a running match needs: the time, plus one-shot timers at an absolute time. Injected so the
// tests drive time by hand (ARCH-6).

/** An armed timer, opaque to everyone but the clock that made it. */
export type Timer = object;

export interface TimerClock extends Clock {
  /** Calls `fire` once at `at` (milliseconds since the epoch), or soon after when it is already past. */
  setTimer(at: number, fire: () => void): Timer;
  clearTimer(timer: Timer): void;
}

/** setTimeout cannot wait longer than this; a later deadline re-arms when the first wait ends. */
const MAX_DELAY_MS = 2 ** 31 - 1;

/** The process clock: `Date.now` and `setTimeout`. */
export function systemClock(): TimerClock {
  const handles = new WeakMap<Timer, ReturnType<typeof setTimeout>>();
  const now = () => Date.now();

  function wait(timer: Timer, at: number, fire: () => void): void {
    const delay = Math.max(0, at - now());
    handles.set(
      timer,
      setTimeout(
        () => {
          if (delay > MAX_DELAY_MS) wait(timer, at, fire);
          else {
            handles.delete(timer);
            fire();
          }
        },
        Math.min(delay, MAX_DELAY_MS),
      ),
    );
  }

  return {
    now,
    setTimer(at, fire) {
      const timer = {};
      wait(timer, at, fire);
      return timer;
    },
    clearTimer(timer) {
      clearTimeout(handles.get(timer));
      handles.delete(timer);
    },
  };
}
