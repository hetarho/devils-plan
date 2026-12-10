import type { AnyEngine } from '@archive/engine';
import { createAdmin } from '../admin.ts';
import { createApp } from '../app.ts';
import { type DecisionClient, missingKeyClient } from '../match/decisions.ts';
import { type TimerClock, clearingStore, createMatches, createRoomTimers } from '../match/index.ts';
import type { Ids, Room, Store } from '../rooms/index.ts';
import { type Hub, createHub } from '../ws/index.ts';
import { createModes } from './modes.ts';

// The running server's parts wired together: one room timer set, the store that clears a removed
// room's timer, the HTTP app, the match runtime with the room modes, and the hub that carries their
// requests. Rooms already in the store, read back at boot, get their timers back. A room whose timer
// step or restore fails closes alone through the hub (ARCH-8). main.ts supplies the real clock, store,
// IDs and engines; tests supply fakes.

export interface ServerDeps {
  clock: TimerClock;
  store: Store;
  ids: Ids;
  version: string;
  engines: ReadonlyMap<string, AnyEngine>;
  /** A uniform 32-bit integer for seeds and a random game level. */
  random(): number;
  matchId(): string;
  /** The effective admin password hash and the optional token secret (ARCH-14); main.ts reads them. Without it no connection can be admin. */
  admin?: { passwordHash: string; tokenSecret?: string | undefined };
  /** Where AI seats get their moves; without it every AI turn reports a missing key and plays the built-in move. */
  decisions?: DecisionClient;
  /** Hidden Word excludes the room's previous five deals (GAMES-22); main.ts turns it on with the current edition. */
  excludeWordDeals?: boolean;
  /** The edition new Hidden Word matches are dealt from; unset keeps the original table (GAMES-16). */
  wordEdition?: string;
}

export function composeServer(deps: ServerDeps) {
  const { clock, engines } = deps;
  // The match runtime and the hub publish through each other: a timer-driven change reaches every viewer.
  const joined: { hub?: Hub } = {};
  const timers = createRoomTimers(clock, (code, error) => {
    const room = store.get(code);
    if (room && joined.hub) joined.hub.fail(room, error);
    else console.error('room timer failed', { room: code }, error);
  });
  const store = clearingStore(deps.store, timers);
  const { app, lobby } = createApp({ clock, store, ids: deps.ids, version: deps.version });
  const publish = (room: Room) => {
    joined.hub?.publish(room);
  };
  const matches = createMatches({
    clock,
    store,
    timers,
    engines,
    random: () => deps.random(),
    matchId: () => deps.matchId(),
    publish,
    decisions: deps.decisions ?? missingKeyClient,
    ...(deps.excludeWordDeals && { excludeWordDeals: true }),
    ...(deps.wordEdition !== undefined && { wordEdition: deps.wordEdition }),
    notifyAdmins: (room, text) => {
      joined.hub?.notifyAdmins(room, text);
    },
  });
  const modes = createModes({ clock, store, lobby, matches, engines, publish });
  const hub = createHub({
    lobby,
    version: deps.version,
    admin: deps.admin && createAdmin({ ...deps.admin, clock }),
    handlers: { ...matches.handlers(), ...modes.handlers() },
    view: (seat) => modes.view(seat),
    beforeLeave: (seat) => {
      modes.leave(seat);
    },
    onAbsent: (seat) => {
      matches.absent(seat);
    },
    // A closed room ends without a result: the timer and any AI turn stop, nothing is settled (ADMIN-6).
    onClose: (room) => {
      matches.remove(room.code);
    },
    // A failed room stops the same way and leaves the store, practice rooms included (ARCH-8).
    onFault: (room) => {
      matches.remove(room.code);
      store.delete(room.code);
    },
  });
  joined.hub = hub;
  // Rooms the store read back at boot keep running from where they were (ARCH-9, PLAY-14); one that cannot
  // resume, such as a game whose score edition was removed, closes alone and the boot goes on (ARCH-8).
  for (const room of store.rooms()) {
    try {
      modes.resume(room);
    } catch (error) {
      hub.fail(room, error);
    }
  }
  return { app, hub, lobby, matches, modes, store, timers };
}
