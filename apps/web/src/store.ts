import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { StoreApi } from 'zustand/vanilla';
import type { RoomView } from '@archive/contracts';
import type { ConnectionStatus } from './net/socket.ts';

// The app's state (ARCH-10): identity, connection, the room view and the screen. Screens switch on
// this state, not on URLs, as in the legacy public/app.js.

/** entry: type the player ID; rooms: the room list; room: inside a room, drawn from `view`. */
export type Screen = 'entry' | 'rooms' | 'room';

export interface AppState {
  deviceId: string;
  /** The player ID that prefills the entry. */
  name: string;
  connection: { status: ConnectionStatus; attempt: number };
  /** The whole room as the server last sent it; replaced, never merged (ARCH-8). */
  view: RoomView | null;
  screen: Screen;
  /** After `seatHeld`: the room this tab enters as a new player (PLAY-13). */
  entryRoom: string | null;
  /** The latest refusal or error to show; game screens own their own warnings later. */
  notice: string | null;
  /** The server's version when it differs from this build; the next screen change reloads (PLAY-14). */
  update: string | null;
  /** Admin status as the server last said it; never set from the client (ADMIN-1). */
  admin: boolean;
  /** Raised when the room list changed on the server, so the list fetches again at once (ADMIN-6). */
  roomsStamp: number;
}

export interface AppActions {
  /** Moves to another screen, or reloads instead when a new version waits (PLAY-14). */
  go(screen: Screen): void;
  setConnection(status: ConnectionStatus, attempt: number): void;
  setName(name: string): void;
  /** Replaces the whole view and shows the room. */
  receiveView(view: RoomView): void;
  /** Drops the room view, as after leaving or a refused resume. */
  clearRoom(screen: Screen): void;
  /** Another tab holds this device's seat: show the entry to join the room as a new player. */
  enterAsNew(room: string): void;
  setNotice(notice: string | null): void;
  updateAvailable(version: string): void;
  setAdmin(admin: boolean): void;
  roomsChanged(): void;
}

export type AppStore = StoreApi<AppState & AppActions>;

export interface AppStoreDeps {
  deviceId: string;
  name: string;
  /** A seat is saved to resume: start in the room screen until its first view (PLAY-13). */
  resuming: boolean;
  /** Reloads for the new version; false when the reload guard holds it back. */
  reload: () => boolean;
}

export function createAppStore({ deviceId, name, resuming, reload }: AppStoreDeps): AppStore {
  return createStore<AppState & AppActions>()((set, get) => {
    const go = (screen: Screen) => {
      if (get().screen === screen) return;
      if (get().update !== null && reload()) return;
      set({ screen });
    };
    return {
      deviceId,
      name,
      connection: { status: 'connecting', attempt: 0 },
      view: null,
      screen: resuming ? 'room' : name ? 'rooms' : 'entry',
      entryRoom: null,
      notice: null,
      update: null,
      admin: false,
      roomsStamp: 0,
      go,
      setConnection: (status, attempt) => {
        set({ connection: { status, attempt } });
      },
      setName: (next) => {
        set({ name: next });
      },
      receiveView: (view) => {
        set({ view, entryRoom: null });
        go('room');
      },
      clearRoom: (screen) => {
        set({ view: null });
        go(screen);
      },
      enterAsNew: (room) => {
        set({ view: null, entryRoom: room });
        go('entry');
      },
      setNotice: (notice) => {
        set({ notice });
      },
      roomsChanged: () => {
        set({ roomsStamp: get().roomsStamp + 1 });
      },
      setAdmin: (admin) => {
        set({ admin });
      },
      updateAvailable: (version) => {
        set({ update: version });
      },
    };
  });
}

/** Reads a slice of the app store in a component. */
export function useApp<T>(store: AppStore, select: (state: AppState & AppActions) => T): T {
  return useStore(store, select);
}
