import { z } from 'zod';
import { gameActionSchema } from './match-view.ts';
import {
  aiBotSchema,
  botChoiceSchema,
  botLevelSchema,
  gameLevelSchema,
  playerNameSchema,
  roomCodeSchema,
  roomViewSchema,
  seatTokenSchema,
} from './room.ts';

// Messages on the one WebSocket at /ws (ARCH-8). Every message is a JSON object with a `type`.
// Room creation and the room list stay HTTP (room.ts).

/** The build's commit SHA: `BUILD_VERSION` on the server, `import.meta.env.VITE_BUILD_VERSION` on the web. */
export const buildVersionSchema = z.string().min(1).max(64);
/** The random device ID kept in localStorage (ARCH-8, PLAY-13). */
export const deviceIdSchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);
/** The random tab ID kept in sessionStorage across a reload of one tab (ARCH-8, PLAY-13). */
export const tabIdSchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);
/** Admin status token: base64url HMAC-SHA256 bound to the device ID (ARCH-14). */
export const adminTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

const message = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) =>
  z.object({ type: z.literal(type), ...shape });

function createClientMessageSchema() {
  /** Where a round-scoped request was made; a request for another match, game or round is stale. */
  const roundRef = {
    matchId: z.string().optional(),
    gameIndex: z.int().nonnegative(),
    round: z.int().nonnegative(),
  };

  return z.discriminatedUnion('type', [
    message('hello', {
      deviceId: deviceIdSchema,
      /** Optional so an app build from before tab IDs keeps working during a rollout (PLAY-14). */
      tab: tabIdSchema.optional(),
      version: buildVersionSchema,
      resume: z.object({ room: roomCodeSchema, token: seatTokenSchema }).optional(),
      admin: adminTokenSchema.optional(),
    }),
    message('admin.login', { password: z.string().min(1).max(128) }),
    message('admin.logout', {}),
    /** An admin closes a listed room, waiting or in a game (ADMIN-6). */
    message('admin.closeRoom', { room: roomCodeSchema }),
    message('room.join', { room: roomCodeSchema, name: playerNameSchema }),
    message('room.leave', {}),
    /** App-level liveness check, answered with `pong`, also before `hello` (PLAY-15). */
    message('ping', {}),
    /** The page was hidden or shown again; a hidden page lets go of a held button at that moment (GAMES-28). */
    message('visibility', { state: z.enum(['visible', 'hidden']) }),
    message('room.start', {
      game: z.string().optional(),
      difficulty: gameLevelSchema.optional(),
      matchVariant: z.string().optional(),
      /** The catalogue entry the start came from; a legend variant starts only from its own entry (GAMES-23). */
      entry: z.string().optional(),
      botDifficulty: botLevelSchema.optional(),
      botAi: aiBotSchema.optional(),
      /** Practice: one choice per computer seat, in the order of their names (GAMES-11, ADMIN-2). */
      bots: z.array(botChoiceSchema).max(15).optional(),
      /** Practice observe mode: computers take every seat and the admin watches (ADMIN-7). */
      observe: z.boolean().optional(),
    }),
    message('room.seat', { slot: z.int().min(1).max(16), occupied: z.boolean() }),
    /** Without `slot` sets the room default; null returns a bot seat to the default (GAMES-11). */
    message('room.botLevel', {
      slot: z.int().min(1).max(16).optional(),
      difficulty: z.union([botLevelSchema, aiBotSchema]).nullable(),
    }),
    message('room.pieces', { gameIndex: z.int().nonnegative(), use: z.boolean() }),
    message('room.reveal', roundRef),
    message('room.next', roundRef),
    message('room.rematch', {}),
    message('room.replay', { difficulty: gameLevelSchema }),
    message('room.tournament', {
      step: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('token'), target: z.string().nullable() }),
        z.object({ kind: z.literal('trial') }),
        z.object({ kind: z.literal('begin') }),
        z.object({ kind: z.literal('settle') }),
      ]),
    }),
    message('game.answer', { ...roundRef, value: z.unknown() }),
    message('game.draft', { ...roundRef, value: z.unknown() }),
    /** `turn` echoes the view's turn key so an outdated turn is refused without replaying (PLAY-8). */
    message('game.act', {
      matchId: z.string().optional(),
      gameIndex: z.int().nonnegative(),
      turn: z.union([z.string(), z.number()]),
      action: gameActionSchema,
    }),
  ]);
}

// Only the server parses client messages. The web bundle can drop this side-effect-free initializer.
export const clientMessageSchema = /* @__PURE__ */ createClientMessageSchema();
export type ClientMessage = z.infer<typeof clientMessageSchema>;

/** Why an action was refused; `stale_turn` refreshes the view without replaying the action (PLAY-8). */
export const rejectionCodeSchema = z.enum(['invalid_move', 'unavailable_move', 'stale_turn']);

export const serverMessageSchema = z.discriminatedUnion('type', [
  /** The first reply; a web build with another version reloads at its next screen change (PLAY-14). */
  message('welcome', {
    version: buildVersionSchema,
    deviceId: deviceIdSchema,
    admin: z.boolean().optional(),
  }),
  /** Answers `admin.login` or `admin.logout`; a failed login answers `error` instead (ADMIN-1). */
  message('admin', { admin: z.boolean(), token: adminTokenSchema.optional() }),
  /** An admin-only notice, such as an AI turn's fallback (ADMIN-4). */
  message('notice', { text: z.string().min(1).max(200) }),
  /** The whole room as this viewer sees it, after every change and on (re)connect (ARCH-8). */
  message('view', { view: roomViewSchema }),
  /** Seat token for a join, kept with the device ID to resume the seat (PLAY-13). */
  message('seated', { room: roomCodeSchema, token: seatTokenSchema }),
  /** Sent after `room.leave`: the resume ends and the app returns to the room list. */
  message('left', { room: roomCodeSchema }),
  /**
   * A room that closed for good: the seat ends and the app returns to the room list. An admin closed it
   * (ADMIN-6), or with `reason: 'fault'` the room's own step failed and its game could not go on (ARCH-8).
   */
  message('closed', { room: roomCodeSchema, reason: z.enum(['fault']).optional() }),
  /** A refused gameplay action, sent only to its author (PLAY-8). */
  message('rejected', {
    request: z.string(),
    reason: z.string(),
    code: rejectionCodeSchema.optional(),
  }),
  /**
   * Another open tab on this device holds the seat, so this one enters as a new player; also sent to a
   * connection whose seat moved to the same tab's newer connection (PLAY-13).
   */
  message('seatHeld', { room: roomCodeSchema }),
  /** The answer to `ping` (PLAY-15). */
  message('pong', {}),
  /** A refused room request or an unreadable message. */
  message('error', { message: z.string(), request: z.string().optional() }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;
