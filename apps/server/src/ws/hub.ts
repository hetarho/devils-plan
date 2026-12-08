import {
  type ClientMessage,
  type RoomView,
  type ServerMessage,
  clientMessageSchema,
} from '@archive/contracts';
import { type Lobby, type Room, RoomError, type Seat, need } from '../rooms/index.ts';

// The connections of every open app and what they hold: the device, at most one seat, and the
// room that seat is in. Every room change goes through `publish`, which sends each connected viewer
// of the room its whole view (ARCH-8). The socket transport stays in server.ts.

/** The socket side of one connection. */
export interface Peer {
  send(message: ServerMessage): void;
}

/** What a room request handler gets: the seat that sent it, the message and the hub's outputs. */
export interface RequestContext<M extends ClientMessage = ClientMessage> {
  seat: Seat;
  message: M;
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
}

const UNREADABLE = '요청 값을 읽을 수 없습니다.';
const HELLO_FIRST = '연결을 확인하지 못했어요. 페이지를 새로 고쳐 주세요.';
const NOT_SEATED = '방에 다시 입장해 주세요.';
const ALREADY_SEATED = '이미 방에 입장해 있어요.';
const UNSUPPORTED = '아직 처리할 수 없는 요청이에요.';
const FAILED = '요청을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.';

const seatKey = (room: Room, playerId: string) => `${room.code}:${playerId}`;

export function createHub({
  lobby,
  version,
  handlers = {},
  view,
  beforeLeave,
  log = console.error,
}: HubDeps) {
  const viewOf = view ?? ((seat: Seat) => lobby.view(seat));
  const connections = new Set<State>();
  /** Which connection holds each seat, so one seat is open in one tab at a time (PLAY-13). */
  const holders = new Map<string, State>();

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

  /** Sends every connection seated in the room its own whole view, once (ARCH-8). */
  function publish(room: Room): void {
    for (const state of connections) {
      const { seat } = state;
      if (seat?.room.code !== room.code) continue;
      if (!room.players.includes(seat.self)) {
        release(state);
        continue;
      }
      state.peer.send({ type: 'view', view: viewOf(seat) });
    }
  }

  function hello(state: State, message: Extract<ClientMessage, { type: 'hello' }>): void {
    need(state.deviceId === null, 409, HELLO_FIRST);
    state.deviceId = message.deviceId;
    state.tab = message.tab ?? null;
    state.peer.send({ type: 'welcome', version, deviceId: message.deviceId });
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
    state.peer.send({ type: 'view', view: viewOf(seat) });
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
      case 'room.seat':
        lobby.setSeat(seat, message);
        publish(seat.room);
        return;
      case 'room.botLevel':
        lobby.setBotLevel(seat, message);
        publish(seat.room);
        return;
      default: {
        const handler = handlers[message.type] as ((context: RequestContext) => void) | undefined;
        need(handler, 400, UNSUPPORTED);
        handler({
          seat,
          message,
          reply: (reply) => {
            state.peer.send(reply);
          },
          publish,
        });
      }
    }
  }

  function dispatch(state: State, message: ClientMessage): void {
    if (message.type === 'hello') {
      hello(state, message);
      return;
    }
    const { deviceId } = state;
    need(deviceId !== null, 400, HELLO_FIRST);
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

  return {
    publish,

    /** Opens a connection for a socket; nothing reaches it before its `hello`. */
    connect(peer: Peer): Connection {
      const state: State = { peer, deviceId: null, tab: null, seat: null };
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
            dispatch(state, parsed.data);
          } catch (error) {
            if (error instanceof RoomError) {
              peer.send({ type: 'error', message: error.message, request });
              return;
            }
            // A failure outside the room rules is refused to its sender; the hub keeps serving (ARCH-8).
            log('request failed', { request, room: state.seat?.room.code ?? null }, error);
            peer.send({ type: 'error', message: FAILED, request });
          }
        },
        close() {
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
