// The legacy server's limits (server.mjs, ARCH-8): at most 200 rooms, IDs of 1–16 characters, and a
// room is removed 12 hours after its last change.
export const ROOM_LIMITS = Object.freeze({
  maxRooms: 200,
  idleMs: 12 * 60 * 60 * 1000,
  nameMax: 16,
  titleMax: 32,
  /** The longest JSON request body, in characters. */
  bodyMax: 4096,
});
