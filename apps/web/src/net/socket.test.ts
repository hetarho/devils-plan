import type { ServerMessage } from '@archive/contracts';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '../store.ts';
import {
  DEVICE,
  FakeServer,
  lobbyView,
  ManualTimers,
  MemoryStorage,
  ROOM,
  TOKEN,
} from './fake-server.ts';
import { LAST_ROOM_KEY, TAB_SEAT_KEY, createIdentity, seatKey } from './identity.ts';
import { createSession } from './session.ts';
import { createConnection } from './socket.ts';
import type { ConnectionStatus } from './socket.ts';
import { NET_CONFIG } from './config.ts';

const VERSION = 'build-a';
const WELCOME: ServerMessage = { type: 'welcome', version: VERSION, deviceId: DEVICE };
const { livenessPingMs, livenessReplyMs, connectTimeoutMs } = NET_CONFIG;

function setup() {
  const server = new FakeServer();
  const timers = new ManualTimers();
  const messages: ServerMessage[] = [];
  const statuses: ConnectionStatus[] = [];
  let helloCount = 0;
  const connection = createConnection({
    url: 'ws://test/ws',
    createSocket: server.createSocket,
    hello: () => {
      helloCount += 1;
      return { type: 'hello', deviceId: DEVICE, version: VERSION };
    },
    onMessage: (message) => messages.push(message),
    onStatus: (status) => statuses.push(status),
    timers,
    random: () => 1,
  });
  connection.start();
  return { server, timers, messages, statuses, connection, hellos: () => helloCount };
}

/** A socket that has said `welcome`. */
function welcomed() {
  const kit = setup();
  kit.server.last.accept();
  kit.server.last.push(WELCOME);
  return kit;
}

const pings = (sent: { type: string }[]) => sent.filter((m) => m.type === 'ping').length;

describe('socket liveness', () => {
  it('drops a silent socket and reconnects with the same resume', () => {
    const resumeHello = { type: 'hello', deviceId: DEVICE, version: VERSION } as const;
    const { server, timers, statuses } = welcomed();
    const first = server.last;
    first.answersPing = false;

    timers.advance(livenessPingMs - 1);
    expect(pings(first.sent)).toBe(0);
    timers.advance(1);
    expect(pings(first.sent)).toBe(1);

    timers.advance(livenessReplyMs - 1);
    expect(statuses.at(-1)).toBe('open');
    timers.advance(1);
    expect(statuses.at(-1)).toBe('offline');
    expect(first.readyState).toBe(3);

    // The retry waits out its backoff, then opens a new socket that sends hello.
    expect(server.sockets).toHaveLength(1);
    timers.flush();
    expect(server.sockets).toHaveLength(2);
    server.last.accept();
    expect(server.last.sent).toEqual([resumeHello]);
  });

  it('never lets an abandoned socket reach the session after a takeover', () => {
    const local = new MemoryStorage({ [LAST_ROOM_KEY]: ROOM, [seatKey(ROOM)]: TOKEN });
    const tab = new MemoryStorage({ [TAB_SEAT_KEY]: ROOM });
    const server = new FakeServer();
    const timers = new ManualTimers();
    const identity = createIdentity({
      local,
      session: tab,
      newDeviceId: () => DEVICE,
      reloaded: false,
    });
    const store = createAppStore({
      deviceId: DEVICE,
      name: '',
      resuming: identity.resume() !== null,
      reload: () => false,
    });
    const client = createSession({
      store,
      identity,
      version: VERSION,
      socket: { url: 'ws://test/ws', createSocket: server.createSocket, timers, random: () => 1 },
    });
    client.start();
    const old = server.last;
    old.accept();
    old.push(WELCOME);
    old.push({ type: 'view', view: lobbyView(ROOM, ['호스트']) });
    expect(store.getState().screen).toBe('room');

    old.answersPing = false;
    timers.advance(livenessPingMs + livenessReplyMs);
    expect(store.getState().connection.status).toBe('offline');

    // A late seatHeld and a late view from the abandoned socket change nothing.
    old.push({ type: 'seatHeld', room: ROOM });
    old.push({ type: 'view', view: lobbyView(ROOM, ['호스트', '손님']) });
    expect(tab.getItem(TAB_SEAT_KEY)).toBe(ROOM);
    expect(local.getItem(seatKey(ROOM))).toBe(TOKEN);
    expect(store.getState()).toMatchObject({ screen: 'room' });
    expect(store.getState().view?.players).toHaveLength(1);
  });

  it('is kept alive by any server message across many intervals', () => {
    const { server, timers, statuses } = welcomed();
    const socket = server.last;
    // pong answers every ping.
    timers.advance(livenessPingMs * 20);
    expect(pings(socket.sent)).toBe(20);
    expect(statuses.at(-1)).toBe('open');
    expect(server.sockets).toHaveLength(1);
  });

  it('treats a view in the reply window like a pong', () => {
    const { server, timers, statuses } = welcomed();
    const socket = server.last;
    socket.answersPing = false;
    timers.advance(livenessPingMs);
    expect(pings(socket.sent)).toBe(1);
    timers.advance(livenessReplyMs - 1);
    socket.push({ type: 'view', view: lobbyView(ROOM, ['호스트']) });
    timers.advance(livenessPingMs - 1);
    expect(pings(socket.sent)).toBe(1);
    expect(statuses.at(-1)).toBe('open');
    timers.advance(1);
    expect(pings(socket.sent)).toBe(2);
  });

  it('does not hand pong to the session', () => {
    const { server, timers, messages } = welcomed();
    timers.advance(livenessPingMs);
    expect(messages.map((m) => m.type)).toEqual(['welcome']);
    expect(server.last.sent.map((m) => m.type)).toContain('ping');
  });

  it('check() on an open socket pings at once and drops it when unanswered', () => {
    const { server, timers, statuses, connection } = welcomed();
    const socket = server.last;
    socket.answersPing = false;
    timers.advance(1_000);
    connection.check();
    expect(pings(socket.sent)).toBe(1);
    // A second check while the window is open does not extend it.
    timers.advance(livenessReplyMs - 1);
    connection.check();
    expect(statuses.at(-1)).toBe('open');
    timers.advance(1);
    expect(statuses.at(-1)).toBe('offline');
    expect(socket.readyState).toBe(3);
  });

  it('check() on an answering socket keeps it', () => {
    const { server, timers, statuses, connection } = welcomed();
    connection.check();
    expect(pings(server.last.sent)).toBe(1);
    timers.advance(livenessPingMs * 3);
    expect(statuses.at(-1)).toBe('open');
    expect(server.sockets).toHaveLength(1);
  });

  it('check() while a reconnect waits opens a socket at once', () => {
    const { server, timers, statuses, connection } = welcomed();
    server.last.drop();
    expect(statuses.at(-1)).toBe('offline');
    expect(timers.pending()).toHaveLength(1);
    connection.check();
    expect(server.sockets).toHaveLength(2);
    expect(statuses.at(-1)).toBe('connecting');
    // The abandoned retry timer is gone, so it opens no third socket.
    timers.advance(1_000);
    expect(server.sockets).toHaveLength(2);
  });

  it('check() while connecting or stopped does nothing', () => {
    const { server, connection } = setup();
    connection.check();
    expect(server.sockets).toHaveLength(1);
    connection.stop();
    connection.check();
    expect(server.sockets).toHaveLength(1);
  });

  it('drops a socket that has no welcome by the connect timeout and retries with backoff', () => {
    const { server, timers, statuses, hellos } = setup();
    server.last.accept();
    expect(hellos()).toBe(1);
    timers.advance(connectTimeoutMs - 1);
    expect(statuses.at(-1)).toBe('connecting');
    timers.advance(1);
    expect(statuses.at(-1)).toBe('offline');
    expect(server.sockets[0]?.readyState).toBe(3);
    expect(timers.pending()).toEqual([500]);
    timers.advance(500);
    expect(server.sockets).toHaveLength(2);
  });

  it('a welcome cancels the connect timeout', () => {
    const { server, timers, statuses } = welcomed();
    timers.advance(connectTimeoutMs * 2);
    expect(statuses.at(-1)).toBe('open');
    expect(server.sockets).toHaveLength(1);
  });

  it('stop() clears every timer', () => {
    const { server, timers, connection } = welcomed();
    connection.stop();
    expect(timers.pending()).toEqual([]);
    expect(server.sockets).toHaveLength(1);
  });
});
