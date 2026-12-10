import type { Store } from '../rooms/index.ts';
import type { Timer, TimerClock } from './clock.ts';

// One timer per room at its next deadline (ARCH-8): bots and countdowns advance from it, never from
// client requests. A step that throws is handed to `onFault` with its room code, so one room's fault never
// reaches the process (ARCH-8).

export interface RoomTimers {
  /** Sets the room's one timer to `at`, replacing any other; null clears it. */
  arm(code: string, at: number | null, fire: () => void): void;
  clear(code: string): void;
  /** When the room's timer fires next, or null. */
  dueAt(code: string): number | null;
  /** How many rooms have a pending timer. */
  size(): number;
}

export function createRoomTimers(
  clock: TimerClock,
  onFault: (code: string, error: unknown) => void = (code, error) => {
    console.error('room timer failed', { room: code }, error);
  },
): RoomTimers {
  const pending = new Map<string, { at: number; timer: Timer }>();

  function clear(code: string): void {
    const entry = pending.get(code);
    if (!entry) return;
    clock.clearTimer(entry.timer);
    pending.delete(code);
  }

  return {
    arm(code, at, fire) {
      clear(code);
      if (at === null) return;
      const entry = {
        at,
        timer: clock.setTimer(at, () => {
          if (pending.get(code) === entry) pending.delete(code);
          try {
            fire();
          } catch (error) {
            onFault(code, error);
          }
        }),
      };
      pending.set(code, entry);
    },
    clear,
    dueAt: (code) => pending.get(code)?.at ?? null,
    size: () => pending.size,
  };
}

/** The store with a removed room's timer cleared, whether it closed empty or idled out. */
export function clearingStore(store: Store, timers: RoomTimers): Store {
  return {
    ...store,
    delete(code) {
      timers.clear(code);
      store.delete(code);
    },
  };
}
