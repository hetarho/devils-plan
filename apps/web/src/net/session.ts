import type { ClientMessage, CreateRoomRequest, ServerMessage } from '@archive/contracts';
import type { AppStore } from '../store.ts';
import type { Identity } from './identity.ts';
import { fetchRooms, postRoom } from './rooms-api.ts';
import type { FetchLike } from './rooms-api.ts';
import { createConnection } from './socket.ts';
import type { ConnectionDeps } from './socket.ts';

// Wires the socket to the store and the saved identity: `hello` carries the device ID and the seat
// to resume (PLAY-13), each `view` replaces the room (ARCH-8), and `welcome` flags a new version (PLAY-14).

export interface SessionDeps {
  store: AppStore;
  identity: Identity;
  version: string;
  socket: Pick<ConnectionDeps, 'url' | 'createSocket' | 'timers' | 'random'>;
  /** The HTTP client of the room list and room creation. */
  fetch?: FetchLike;
}

export type Session = ReturnType<typeof createSession>;

/** The room closed because its game could not go on (ARCH-8). */
export const ROOM_FAULT = '게임을 이어갈 수 없어 방을 닫았어요.';
/** The room screen failed to draw, so this app left the room (ARCH-8). */
export const DRAW_FAULT = '화면을 그리지 못해 방에서 나왔어요.';

export function createSession({ store, identity, version, socket, fetch }: SessionDeps) {
  const http: FetchLike = fetch ?? ((input, init) => globalThis.fetch(input, init));
  /** The seat this connection's `hello` asked to resume, so a refusal forgets that one. */
  let resuming: string | null = null;
  /** The room this app left after its screen failed to draw: its late views are ignored (ARCH-8). */
  let abandoned: string | null = null;

  const hello = (): ClientMessage => {
    const resume = identity.resume();
    resuming = resume?.room ?? null;
    const admin = identity.adminToken();
    return {
      type: 'hello',
      deviceId: identity.deviceId(),
      tab: identity.tabId(),
      version,
      ...(resume && { resume }),
      ...(admin && { admin }),
    };
  };

  const handle = (message: ServerMessage): void => {
    const app = store.getState();
    switch (message.type) {
      case 'welcome':
        if (message.version !== version) app.updateAvailable(message.version);
        app.setAdmin(message.admin === true);
        // A refused token is dropped so it is not sent again (ARCH-14).
        if (message.admin !== true) identity.clearAdminToken();
        return;
      case 'admin':
        app.setAdmin(message.admin);
        if (message.admin && message.token) identity.saveAdminToken(message.token);
        else if (!message.admin) identity.clearAdminToken();
        app.setNotice(null);
        return;
      case 'view':
        if (message.view.code === abandoned) return;
        resuming = null;
        app.receiveView(message.view);
        return;
      case 'seated':
        abandoned = null;
        identity.seated(message);
        return;
      case 'left':
        if (message.room === abandoned) abandoned = null;
        identity.forget(message.room);
        app.clearRoom('rooms');
        return;
      case 'closed': {
        identity.forget(message.room);
        const fault = message.reason === 'fault';
        // A failed room also reaches a tab still waiting for its first view of it (ARCH-8).
        if (app.view?.code === message.room || (fault && resuming === message.room)) {
          if (resuming === message.room) resuming = null;
          app.clearRoom('rooms');
          app.setNotice(fault ? ROOM_FAULT : '관리자가 방을 닫았어요.');
        } else {
          app.setNotice(fault ? ROOM_FAULT : '방을 닫았어요.');
        }
        app.roomsChanged();
        return;
      }
      case 'seatHeld':
        resuming = null;
        identity.release();
        identity.renewTab();
        app.enterAsNew(message.room);
        return;
      case 'notice':
        app.setNotice(message.text);
        return;
      case 'rejected':
        app.setNotice(message.reason);
        return;
      case 'error':
        if (message.request === 'hello' && resuming !== null) {
          // The seat is gone (room removed, player left): stop resuming it.
          identity.forget(resuming);
          resuming = null;
          app.clearRoom('rooms');
        }
        app.setNotice(message.message);
        return;
    }
  };

  const connection = createConnection({
    ...socket,
    hello,
    onMessage: handle,
    onStatus: (status, attempt) => {
      store.getState().setConnection(status, attempt);
    },
  });

  return {
    start: () => {
      connection.start();
    },
    stop: () => {
      connection.stop();
    },
    send: (message: ClientMessage) => connection.send(message),
    /** The tab was shown or the network is back: probe the socket or reconnect now (PLAY-15). */
    check: () => {
      connection.check();
    },
    /** Keeps the typed player ID for the next entry. */
    rename: (name: string) => {
      identity.saveName(name);
      store.getState().setName(name.trim());
    },
    /** The open rooms over HTTP. */
    rooms: () => fetchRooms(http),
    /**
     * Opens a room over HTTP, keeps the creator's seat token and reconnects, so the new connection's
     * `hello` resumes that seat and the server sends its view (PLAY-13).
     */
    create: async (request: CreateRoomRequest) => {
      const { token, state } = await postRoom(http, identity.deviceId(), request);
      identity.saveName(request.name);
      store.getState().setName(request.name.trim());
      identity.seated({ room: state.code, token });
      connection.stop();
      connection.start();
      store.getState().receiveView(state);
    },
    /** Joins a room with the typed player ID, which is kept for the next entry. */
    join: (room: string, name: string) => {
      identity.saveName(name);
      store.getState().setName(name.trim());
      return connection.send({ type: 'room.join', room, name: name.trim() });
    },
    /** Asks the server to make this connection admin; the password is sent once and never kept. */
    adminLogin: (password: string) => connection.send({ type: 'admin.login', password }),
    adminLogout: () => {
      // The token goes at once; the server's reply sets the store.
      identity.clearAdminToken();
      return connection.send({ type: 'admin.logout' });
    },
    /** An admin closes a listed room (ADMIN-6); the server refuses anyone else. */
    closeRoom: (room: string) => connection.send({ type: 'admin.closeRoom', room }),
    leave: () => connection.send({ type: 'room.leave' }),
    /**
     * The room screen failed to draw (ARCH-8): this seat leaves the room and the app returns to the room list
     * with a notice. Views of that room that were already on their way no longer bring the screen back.
     */
    abandon: () => {
      const app = store.getState();
      const room = app.view?.code ?? resuming ?? identity.resume()?.room ?? null;
      if (room !== null) {
        abandoned = room;
        identity.forget(room);
      }
      resuming = null;
      connection.send({ type: 'room.leave' });
      app.clearRoom('rooms');
      app.setNotice(DRAW_FAULT);
    },
  };
}
