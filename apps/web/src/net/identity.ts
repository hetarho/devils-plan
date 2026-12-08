import {
  adminTokenSchema,
  deviceIdSchema,
  playerNameSchema,
  roomCodeSchema,
  seatTokenSchema,
  tabIdSchema,
} from '@archive/contracts';

// The device's identity and seats (ARCH-8, PLAY-13): a random device ID and the typed player ID in
// localStorage, one seat token per room in localStorage, and the room this tab sits in in
// sessionStorage, so a reload resumes the tab's own seat and a new tab the device's latest one.

/** The subset of the Web Storage API the identity uses; storage that throws behaves as empty. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const DEVICE_KEY = 'brain-games-device';
/** The admin status token, beside the device ID (ARCH-14). */
export const ADMIN_KEY = 'brain-games-admin';
/** The legacy site's saved player ID; the app reads and keeps it on the same origin (ARCH-13). */
export const LEGACY_ID_KEY = 'brain-games-id';
/** The room this device joined last, resumed by a new tab. */
export const LAST_ROOM_KEY = 'brain-games-last-room';
/** The room this tab sits in, resumed by a reload of the same tab (sessionStorage). */
export const TAB_SEAT_KEY = 'brain-games-tab-seat';
/** The seat token of the room this tab sits in (sessionStorage), so two tabs in one room each resume their own. */
export const TAB_TOKEN_KEY = 'brain-games-tab-token';
/** This tab's random ID, kept only across a reload of the tab (sessionStorage; ARCH-8). */
export const TAB_ID_KEY = 'brain-games-tab';
export const seatKey = (room: string) => `brain-games-seat:${room}`;

export interface SeatRef {
  room: string;
  token: string;
}

export interface IdentityDeps {
  local: KeyValueStore | null;
  session: KeyValueStore | null;
  /** A new device ID; injected so tests stay deterministic. */
  newDeviceId?: () => string;
  /** The page load is a reload of this tab: only then may it keep its stored tab ID (ARCH-8). */
  reloaded: boolean;
  /** A new tab ID, the same form as a device ID. */
  newTabId?: () => string;
}

export type Identity = ReturnType<typeof createIdentity>;

export function createIdentity({
  local,
  session,
  newDeviceId = randomDeviceId,
  reloaded,
  newTabId = randomDeviceId,
}: IdentityDeps) {
  const read = (store: KeyValueStore | null, key: string) => {
    try {
      return store?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const write = (store: KeyValueStore | null, key: string, value: string | null) => {
    try {
      if (value === null) store?.removeItem(key);
      else store?.setItem(key, value);
    } catch {
      // Storage refused (private mode, quota): the open tab still plays.
    }
  };
  const seatIn = (room: string | null): SeatRef | null => {
    if (!roomCodeSchema.safeParse(room).success || room === null) return null;
    const token = read(local, seatKey(room));
    return seatTokenSchema.safeParse(token).success && token !== null ? { room, token } : null;
  };
  /** This tab's own seat; a page from before the tab token falls back to the device's token for the room. */
  const tabSeat = (): SeatRef | null => {
    const room = read(session, TAB_SEAT_KEY);
    const token = read(session, TAB_TOKEN_KEY);
    if (room !== null && token !== null && roomCodeSchema.safeParse(room).success) {
      if (seatTokenSchema.safeParse(token).success) return { room, token };
    }
    return token === null ? seatIn(room) : null;
  };

  let deviceId = read(local, DEVICE_KEY);
  if (!deviceIdSchema.safeParse(deviceId).success || deviceId === null) {
    deviceId = newDeviceId();
    write(local, DEVICE_KEY, deviceId);
  }
  const device: string = deviceId;

  // A duplicated or restored tab copies sessionStorage, so only a reload may keep the stored tab ID.
  const stored = read(session, TAB_ID_KEY);
  let tab: string =
    stored !== null && reloaded && tabIdSchema.safeParse(stored).success ? stored : '';
  if (tab === '') {
    tab = newTabId();
    write(session, TAB_ID_KEY, tab);
  }

  return {
    deviceId: () => device,
    tabId: (): string => tab,
    /** Another tab took this tab's seat: make a new tab ID so a reconnect does not take it back. */
    renewTab: () => {
      tab = newTabId();
      write(session, TAB_ID_KEY, tab);
    },
    /** The stored admin token, or null when none or malformed. */
    adminToken: (): string | null => {
      const token = read(local, ADMIN_KEY);
      return token !== null && adminTokenSchema.safeParse(token).success ? token : null;
    },
    saveAdminToken: (token: string) => {
      write(local, ADMIN_KEY, token);
    },
    clearAdminToken: () => {
      write(local, ADMIN_KEY, null);
    },
    /** The saved player ID that prefills the entry, from the legacy key. */
    name: () => {
      const saved = read(local, LEGACY_ID_KEY);
      return saved !== null && playerNameSchema.safeParse(saved).success ? saved.trim() : '';
    },
    saveName: (name: string) => {
      write(local, LEGACY_ID_KEY, name.trim());
    },
    /** The seat to resume: this tab's own seat after a reload, else the device's last seat. */
    resume: (): SeatRef | null => tabSeat() ?? seatIn(read(local, LAST_ROOM_KEY)),
    /**
     * A join was seated: keep its token for the room as the device's latest, and as this tab's own, since
     * two tabs of one browser share localStorage and may sit in the same room (PLAY-13).
     */
    seated: ({ room, token }: SeatRef) => {
      write(local, seatKey(room), token);
      write(local, LAST_ROOM_KEY, room);
      write(session, TAB_SEAT_KEY, room);
      write(session, TAB_TOKEN_KEY, token);
    },
    /** Another tab holds the seat: this tab stops resuming it and enters as a new player (PLAY-13). */
    release: () => {
      write(session, TAB_SEAT_KEY, null);
      write(session, TAB_TOKEN_KEY, null);
    },
    /**
     * Leaving or a refused resume ends this seat's resume (PLAY-13). The device's token for the room goes
     * only when it is this seat's, so another tab's seat in the same room still resumes.
     */
    forget: (room: string) => {
      const own = tabSeat();
      const mine = own?.room === room ? own.token : null;
      const device = read(local, seatKey(room));
      if (mine === null || device === mine) {
        write(local, seatKey(room), null);
        if (read(local, LAST_ROOM_KEY) === room) write(local, LAST_ROOM_KEY, null);
      }
      if (read(session, TAB_SEAT_KEY) === room) {
        write(session, TAB_SEAT_KEY, null);
        write(session, TAB_TOKEN_KEY, null);
      }
    },
  };
}

/** 128 random bits as 22 base64url characters, within `deviceIdSchema`. */
export function randomDeviceId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}
