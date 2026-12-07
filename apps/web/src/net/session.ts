import type { ClientMessage, ServerMessage } from '@archive/contracts';
import type { AppStore } from '../store.ts';
import type { Identity } from './identity.ts';
import { createConnection } from './socket.ts';
import type { ConnectionDeps } from './socket.ts';

// Wires the socket to the store and the saved identity: `hello` carries the device ID and the seat
// to resume (PLAY-13), each `view` replaces the room (ARCH-8), and `welcome` flags a new version (PLAY-14).

export interface SessionDeps {
  store: AppStore;
  identity: Identity;
  version: string;
  socket: Pick<ConnectionDeps, 'url' | 'createSocket' | 'timers' | 'random'>;
}

export type Session = ReturnType<typeof createSession>;

export function createSession({ store, identity, version, socket }: SessionDeps) {
  /** The seat this connection's `hello` asked to resume, so a refusal forgets that one. */
  let resuming: string | null = null;

  const hello = (): ClientMessage => {
    const resume = identity.resume();
    resuming = resume?.room ?? null;
    return {
      type: 'hello',
      deviceId: identity.deviceId(),
      version,
      ...(resume && { resume }),
    };
  };

  const handle = (message: ServerMessage): void => {
    const app = store.getState();
    switch (message.type) {
      case 'welcome':
        if (message.version !== version) app.updateAvailable(message.version);
        return;
      case 'view':
        resuming = null;
        app.receiveView(message.view);
        return;
      case 'seated':
        identity.seated(message);
        return;
      case 'left':
        identity.forget(message.room);
        app.clearRoom('rooms');
        return;
      case 'seatHeld':
        resuming = null;
        identity.release();
        app.enterAsNew(message.room);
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
    /** Joins a room with the typed player ID, which is kept for the next entry. */
    join: (room: string, name: string) => {
      identity.saveName(name);
      store.getState().setName(name.trim());
      return connection.send({ type: 'room.join', room, name: name.trim() });
    },
    leave: () => connection.send({ type: 'room.leave' }),
  };
}
