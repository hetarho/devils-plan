import {
  type ClientMessage,
  type RoomView,
  type ServerMessage,
  clientMessageSchema,
} from '@archive/contracts';
import type { Admin } from '../admin.ts';
import { type Lobby, type Room, RoomError, type Seat, need } from '../rooms/index.ts';

// The connections of every open app and what they hold: the device, at most one seat, and the
// room that seat is in. Every room change goes through `publish`, which sends each connected viewer
// of the room its whole view (ARCH-8). A room whose own step fails outside the room rules, such as a
// view that cannot be built, closes through `fail`: everyone in it returns to the room list (ARCH-8).
// The socket transport stays in server.ts.

/** The socket side of one connection. */
export interface Peer {
  send(message: ServerMessage): void;
}

/** What a room request handler gets: the seat that sent it, the message and the hub's outputs. */
export interface RequestContext<M extends ClientMessage = ClientMessage> {
  seat: Seat;
  message: M;
  /** Whether the connection that sent the request is admin (ADMIN-1). */
  admin: boolean;
  reply(message: ServerMessage): void;
  publish(room: Room): void;
}

/** Handlers for seated requests; later tasks register the match and mode requests (T158, T160). */
export type Handlers = {
  [K in ClientMessage['type']]?: (
    context: RequestContext<Extract<ClientMessage, { type: K }>>,
  ) => void;
};

export interface HubDeps {
  lobby: Lobby;
  /** The build's commit SHA, sent in `welcome` (PLAY-14). */
  version: string;
  handlers?: Handlers;
  /** The whole view for one seat; defaults to the lobby view, a running match supplies its own. */
  view?: (seat: Seat) => RoomView;
  /**
   * Settles a leaving seat's part in a running match, such as `matches.leave(seat)`, before the lobby
   * removes the seat.
   */
  beforeLeave?: (seat: Seat) => void;
  /**
   * A seat's connection closed, or its page was hidden: a game that reads it as letting go acts for the seat at that
   * moment (GAMES-28), such as `matches.absent(seat)`.
   */
  onAbsent?: (seat: Seat) => void;
  /** Checks admin passwords and tokens; without it no connection can become admin. */
  admin?: Admin | undefined;
  /** Stops what a room was running after an admin closed it, with no result (ADMIN-6). */
  onClose?: (room: Room) => void;
  /**
   * Stops what a failed room was running and removes it, with no result (ARCH-8), before everyone in it hears
   * `closed`: such as clearing its timer and AI turn and deleting it from the store.
   */
  onFault?: (room: Room) => void;
  /** Where an unexpected request failure is logged; defaults to `console.error`. */
  log?: (...args: unknown[]) => void;
}

/** One open app, from the transport's point of view. */
export interface Connection {
  receive(text: string): void;
  close(): void;
}

interface State {
  peer: Peer;
  deviceId: string | null;
  tab: string | null;
  seat: Seat | null;
  /** Set by a right password or a valid token; the server's only source of admin status (ADMIN-1). */
  admin: boolean;
  /** Names this connection in the admin login limit. */
  id: string;
}

const UNREADABLE = '요청 값을 읽을 수 없습니다.';
const HELLO_FIRST = '연결을 확인하지 못했어요. 페이지를 새로 고쳐 주세요.';
const NOT_SEATED = '방에 다시 입장해 주세요.';
const ALREADY_SEATED = '이미 방에 입장해 있어요.';
const ADMIN_OUTSIDE_ROOM = '방에서 나온 뒤에 관리자 모드를 바꿀 수 있어요.';
const ADMIN_ONLY = '관리자만 할 수 있어요.';
const ADMIN_OFF = '관리자 모드를 쓸 수 없어요.';
const UNSUPPORTED = '아직 처리할 수 없는 요청이에요.';
const FAILED = '요청을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.';

const seatKey = (room: Room, playerId: string) => `${room.code}:${playerId}`;

export function createHub({
  lobby,
  version,
  handlers = {},
  view,
  beforeLeave,
  onAbsent,
  onClose,
  onFault,
  admin,
  log = console.error,
}: HubDeps) {
  const viewOf = view ?? ((seat: Seat) => lobby.view(seat));
  const connections = new Set<State>();
  /** Which connection holds each seat, so one seat is open in one tab at a time (PLAY-13). */
  const holders = new Map<string, State>();
  let connectionCount = 0;

  function hold(state: State, seat: Seat): void {
    state.seat = seat;
    holders.set(seatKey(seat.room, seat.self.id), state);
  }

  function release(state: State): void {
    const { seat } = state;
    if (!seat) return;
    const key = seatKey(seat.room, seat.self.id);
    if (holders.get(key) === state) holders.delete(key);
    state.seat = null;
  }

  /**
   * Sends every connection seated in the room its own whole view, once (ARCH-8). The views are all built
   * before any is sent; a room whose view cannot be built closes instead.
   */
  function publish(room: Room): void {
    const views: [State, RoomView][] = [];
    try {
      for (const state of connections) {
        const { seat } = state;
        if (seat?.room.code !== room.code) continue;
        if (!room.players.includes(seat.self)) {
          release(state);
          continue;
        }
        views.push([state, viewOf(seat)]);
      }
    } catch (error) {
      fail(room, error);
      return;
    }
    for (const [state, view] of views) state.peer.send({ type: 'view', view });
  }

  /** Ends every seat held in the room: each connection lets go and hears `message`. Returns who heard it. */
  function announceClosed(room: Room, message: ServerMessage): Set<State> {
    const told = new Set<State>();
    for (const other of connections) {
      if (other.seat?.room.code !== room.code) continue;
      release(other);
      other.peer.send(message);
      told.add(other);
    }
    return told;
  }

  /**
   * A room whose own step failed outside the room rules — its timer, its restore at boot, or a view — cannot go
   * on: it is logged and removed without a result, and everyone in it returns to the room list (ARCH-8). The
   * process and every other room keep running.
   */
  function fail(room: Room, error: unknown): void {
    log('room failed', { room: room.code }, error);
    try {
      onFault?.(room);
    } catch (cleanup) {
      log('room cleanup failed', { room: room.code }, cleanup);
    }
    announceClosed(room, { type: 'closed', room: room.code, reason: 'fault' });
  }

  function hello(state: State, message: Extract<ClientMessage, { type: 'hello' }>): void {
    need(state.deviceId === null, 409, HELLO_FIRST);
    state.deviceId = message.deviceId;
    state.tab = message.tab ?? null;
    // The token is checked against this hello's own device ID, so one device's token never works for another.
    state.admin = !!message.admin && !!admin?.verifyToken(message.deviceId, message.admin);
    state.peer.send({
      type: 'welcome',
      version,
      deviceId: message.deviceId,
      ...(state.admin ? { admin: true } : {}),
    });
    if (!message.resume) return;
    const seat = lobby.resume(message.resume.room, message.resume.token, message.deviceId);
    const holder = holders.get(seatKey(seat.room, seat.self.id));
    if (holder && holder !== state) {
      // The same device and tab reconnecting takes its seat from its own earlier connection (PLAY-13).
      const sameTab =
        message.tab !== undefined &&
        holder.deviceId === message.deviceId &&
        holder.tab === message.tab;
      if (!sameTab) {
        state.peer.send({ type: 'seatHeld', room: seat.room.code });
        return;
      }
      release(holder);
      holder.peer.send({ type: 'seatHeld', room: seat.room.code });
    }
    hold(state, seat);
    let view: RoomView;
    try {
      view = viewOf(seat);
    } catch (error) {
      fail(seat.room, error);
      return;
    }
    state.peer.send({ type: 'view', view });
  }

  async function adminLogin(
    state: State,
    deviceId: string,
    message: Extract<ClientMessage, { type: 'admin.login' }>,
  ): Promise<void> {
    need(admin, 400, ADMIN_OFF);
    const result = await admin.login(deviceId, state.id, message.password);
    if (!connections.has(state)) return;
    need(result.ok, 403, result.ok ? '' : result.message);
    state.admin = true;
    state.peer.send({ type: 'admin', admin: true, token: result.token });
  }

  /** Closes a room for good: everyone seated in it, and the admin who asked, hear `closed` (ADMIN-6). */
  function closeRoom(state: State, code: string): void {
    need(state.admin, 403, ADMIN_ONLY);
    const room = lobby.close(code);
    onClose?.(room);
    const closed: ServerMessage = { type: 'closed', room: room.code };
    if (!announceClosed(room, closed).has(state)) state.peer.send(closed);
    log('room closed by admin', { room: room.code });
  }

  function seated(state: State, message: ClientMessage): void {
    const { seat } = state;
    need(seat, 403, NOT_SEATED);
    need(seat.room.players.includes(seat.self), 403, NOT_SEATED);
    switch (message.type) {
      case 'room.leave':
        beforeLeave?.(seat);
        lobby.leave(seat);
        release(state);
        state.peer.send({ type: 'left', room: seat.room.code });
        publish(seat.room);
        return;
      case 'visibility':
        if (message.state === 'hidden') onAbsent?.(seat);
        return;
      case 'room.seat':
        lobby.setSeat(seat, message);
        publish(seat.room);
        return;
      case 'room.botLevel':
        lobby.setBotLevel(seat, message, state.admin);
        publish(seat.room);
        return;
      default: {
        const handler = handlers[message.type] as ((context: RequestContext) => void) | undefined;
        need(handler, 400, UNSUPPORTED);
        handler({
          seat,
          message,
          admin: state.admin,
          reply: (reply) => {
            state.peer.send(reply);
          },
          publish,
        });
      }
    }
  }

  function dispatch(state: State, message: ClientMessage): Promise<void> | void {
    if (message.type === 'hello') {
      hello(state, message);
      return;
    }
    const { deviceId } = state;
    need(deviceId !== null, 400, HELLO_FIRST);
    if (message.type === 'admin.login' || message.type === 'admin.logout') {
      need(!state.seat, 409, ADMIN_OUTSIDE_ROOM);
      if (message.type === 'admin.login') return adminLogin(state, deviceId, message);
      state.admin = false;
      state.peer.send({ type: 'admin', admin: false });
      return;
    }
    if (message.type === 'admin.closeRoom') {
      closeRoom(state, message.room);
      return;
    }
    if (message.type === 'room.join') {
      need(!state.seat, 409, ALREADY_SEATED);
      const joined = lobby.join(message.room, message.name, deviceId);
      hold(state, joined);
      state.peer.send({ type: 'seated', room: joined.room.code, token: joined.token });
      publish(joined.room);
      return;
    }
    seated(state, message);
  }

  /** Refuses a failed request to its sender; the hub keeps serving (ARCH-8). The body is never logged. */
  function refuse(state: State, request: string, error: unknown): void {
    if (error instanceof RoomError) {
      state.peer.send({ type: 'error', message: error.message, request });
      return;
    }
    log('request failed', { request, room: state.seat?.room.code ?? null }, error);
    state.peer.send({ type: 'error', message: FAILED, request });
    // The room is shown once more: a room that cannot be shown after the failure cannot go on and closes (ARCH-8).
    const room = state.seat?.room;
    if (room) publish(room);
  }

  return {
    publish,
    fail,

    /** Sends `notice` to the room's admin connections only; every other connection hears nothing (ADMIN-4). */
    notifyAdmins(room: Room, text: string): void {
      for (const state of connections) {
        if (state.admin && state.seat?.room.code === room.code) {
          state.peer.send({ type: 'notice', text });
        }
      }
    },

    /** Whether the connection holding this seat is admin; T228 and T229 read it. */
    isAdmin: (seat: Seat) => holders.get(seatKey(seat.room, seat.self.id))?.admin === true,

    /** Opens a connection for a socket; nothing reaches it before its `hello`. */
    connect(peer: Peer): Connection {
      connectionCount += 1;
      const state: State = {
        peer,
        deviceId: null,
        tab: null,
        seat: null,
        admin: false,
        id: String(connectionCount),
      };
      connections.add(state);
      return {
        receive(text) {
          let data: unknown;
          try {
            data = JSON.parse(text);
          } catch {
            data = undefined;
          }
          const parsed = clientMessageSchema.safeParse(data);
          if (!parsed.success) {
            peer.send({ type: 'error', message: UNREADABLE });
            return;
          }
          const request = parsed.data.type;
          if (request === 'ping') {
            peer.send({ type: 'pong' });
            return;
          }
          try {
            const pending = dispatch(state, parsed.data);
            if (pending) {
              pending.catch((error: unknown) => {
                if (connections.has(state)) refuse(state, request, error);
              });
            }
          } catch (error) {
            refuse(state, request, error);
          }
        },
        close() {
          if (state.seat) onAbsent?.(state.seat);
          release(state);
          connections.delete(state);
        },
      };
    },

    /** How many connections are open. */
    size: () => connections.size,
  };
}

export type Hub = ReturnType<typeof createHub>;
