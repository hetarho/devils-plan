import { roomViewSchema } from '@archive/contracts';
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
import {
  DEVICE_KEY,
  LAST_ROOM_KEY,
  LEGACY_ID_KEY,
  TAB_SEAT_KEY,
  createIdentity,
  seatKey,
} from './identity.ts';
import type { FetchLike } from './rooms-api.ts';
import { createSession } from './session.ts';
import { reconnectDelay } from './socket.ts';
import { RELOAD_STAMP_KEY, createReloader } from './version.ts';

const VERSION = 'build-a';

function setup({
  local = new MemoryStorage(),
  session = new MemoryStorage(),
  now = 1_000_000,
  fetch,
}: {
  local?: MemoryStorage;
  session?: MemoryStorage;
  now?: number;
  fetch?: FetchLike;
} = {}) {
  const server = new FakeServer();
  const timers = new ManualTimers();
  const reloads: number[] = [];
  const identity = createIdentity({ local, session, newDeviceId: () => DEVICE });
  const store = createAppStore({
    deviceId: identity.deviceId(),
    name: identity.name(),
    reload: createReloader({ session, now: () => now, reload: () => reloads.push(now) }),
  });
  const client = createSession({
    store,
    identity,
    version: VERSION,
    socket: { url: 'ws://test/ws', createSocket: server.createSocket, timers, random: () => 1 },
    ...(fetch && { fetch }),
  });
  client.start();
  return { server, timers, reloads, identity, store, client, local, session };
}

describe('socket client against a fake server', () => {
  it('fixture views are valid room views', () => {
    expect(roomViewSchema.safeParse(lobbyView(ROOM, ['호스트'])).error).toBeUndefined();
  });

  it('sends hello with the device ID and the saved seat token', () => {
    const local = new MemoryStorage({
      [DEVICE_KEY]: DEVICE,
      [LAST_ROOM_KEY]: ROOM,
      [seatKey(ROOM)]: TOKEN,
    });
    const { server } = setup({ local });
    expect(server.urls).toEqual(['ws://test/ws']);
    server.last.accept();
    expect(server.last.sent).toEqual([
      { type: 'hello', deviceId: DEVICE, version: VERSION, resume: { room: ROOM, token: TOKEN } },
    ]);
  });

  it('creates and keeps a device ID, and sends no resume without a saved seat', () => {
    const local = new MemoryStorage();
    const { server } = setup({ local });
    server.last.accept();
    expect(server.last.sent).toEqual([{ type: 'hello', deviceId: DEVICE, version: VERSION }]);
    expect(local.getItem(DEVICE_KEY)).toBe(DEVICE);
  });

  it('replaces its whole view on each view', () => {
    const { server, store } = setup();
    server.last.accept();
    server.last.push({ type: 'welcome', version: VERSION, deviceId: DEVICE });
    const first = { ...lobbyView(ROOM, ['호스트', '손님']), roundLimit: 3 };
    server.last.push({ type: 'view', view: first });
    expect(store.getState().screen).toBe('room');
    expect(store.getState().view).toEqual(first);

    const second = lobbyView(ROOM, ['호스트']);
    server.last.push({ type: 'view', view: second });
    // Nothing of the first view survives: the dropped player and the missing key are gone.
    expect(store.getState().view).toEqual(second);
    expect(store.getState().view).not.toHaveProperty('roundLimit');
  });

  it('ignores messages outside the contract', () => {
    const { server, store } = setup();
    server.last.accept();
    server.last.push('not json');
    server.last.push(JSON.stringify({ type: 'view', view: { code: 'x' } }));
    expect(store.getState().view).toBeNull();
  });

  it('reconnects with a doubling delay after a drop and resumes the seat it was given', () => {
    const { server, timers, store, client } = setup();
    server.last.accept();
    server.last.push({ type: 'welcome', version: VERSION, deviceId: DEVICE });
    expect(client.join(ROOM, ' 호스트 ')).toBe(true);
    expect(server.last.sent.at(-1)).toEqual({ type: 'room.join', room: ROOM, name: '호스트' });
    server.last.push({ type: 'seated', room: ROOM, token: TOKEN });
    server.last.push({ type: 'view', view: lobbyView(ROOM, ['호스트']) });

    server.last.drop();
    expect(store.getState().connection.status).toBe('offline');
    expect(client.send({ type: 'room.leave' })).toBe(false);
    const delays: number[] = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      delays.push(...timers.pending());
      timers.flush();
      server.last.drop();
    }
    expect(delays).toEqual([500, 1000, 2000, 4000, 8000, 10_000]);
    expect(server.sockets).toHaveLength(7);

    // The server comes back: the hello resumes the seat and the backoff starts over.
    timers.flush();
    server.last.accept();
    expect(server.last.sent).toEqual([
      { type: 'hello', deviceId: DEVICE, version: VERSION, resume: { room: ROOM, token: TOKEN } },
    ]);
    server.last.push({ type: 'welcome', version: VERSION, deviceId: DEVICE });
    expect(store.getState().connection).toEqual({ status: 'open', attempt: 0 });
    server.last.drop();
    expect(timers.pending()).toEqual([500]);
  });

  it('stops reconnecting once stopped', () => {
    const { server, timers, client } = setup();
    server.last.drop();
    client.stop();
    expect(timers.pending()).toEqual([]);
    expect(server.sockets).toHaveLength(1);
  });

  it('jitters half of each reconnect delay', () => {
    const config = { reconnectBaseMs: 500, reconnectMaxMs: 10_000 };
    expect(reconnectDelay(0, 0, config)).toBe(250);
    expect(reconnectDelay(3, 0.5, config)).toBe(3000);
    expect(reconnectDelay(10, 1, config)).toBe(10_000);
  });

  it('shows the entry as a new player on seatHeld, prefilled with the saved ID', () => {
    const local = new MemoryStorage({
      [LEGACY_ID_KEY]: '호스트',
      [LAST_ROOM_KEY]: ROOM,
      [seatKey(ROOM)]: TOKEN,
    });
    const { server, store, session, client } = setup({ local });
    expect(store.getState().screen).toBe('rooms');
    server.last.accept();
    server.last.push({ type: 'welcome', version: VERSION, deviceId: DEVICE });
    server.last.push({ type: 'seatHeld', room: ROOM });
    expect(store.getState()).toMatchObject({
      screen: 'entry',
      entryRoom: ROOM,
      name: '호스트',
      view: null,
    });
    // This tab stops resuming; the other tab keeps the device's seat.
    expect(session.getItem(TAB_SEAT_KEY)).toBeNull();
    expect(local.getItem(seatKey(ROOM))).toBe(TOKEN);

    // Joining as a new player gives this tab its own seat, resumed by its next reload.
    client.join(ROOM, '둘째');
    const second = 'b'.repeat(48);
    server.last.push({ type: 'seated', room: ROOM, token: second });
    server.last.push({ type: 'view', view: lobbyView(ROOM, ['호스트', '둘째'], 1) });
    expect(store.getState()).toMatchObject({ screen: 'room', entryRoom: null });
    expect(session.getItem(TAB_SEAT_KEY)).toBe(ROOM);
    expect(local.getItem(seatKey(ROOM))).toBe(second);
  });

  it('forgets a seat the server refuses to resume and after leaving', () => {
    const local = new MemoryStorage({ [LAST_ROOM_KEY]: ROOM, [seatKey(ROOM)]: TOKEN });
    const refused = setup({ local });
    refused.server.last.accept();
    refused.server.last.push({
      type: 'error',
      message: '방에 다시 입장해 주세요.',
      request: 'hello',
    });
    expect(local.getItem(seatKey(ROOM))).toBeNull();
    expect(refused.store.getState().notice).toBe('방에 다시 입장해 주세요.');

    const { server, store, client, local: kept, session } = setup();
    server.last.accept();
    client.join(ROOM, '호스트');
    server.last.push({ type: 'seated', room: ROOM, token: TOKEN });
    server.last.push({ type: 'view', view: lobbyView(ROOM, ['호스트']) });
    client.leave();
    server.last.push({ type: 'left', room: ROOM });
    expect(store.getState()).toMatchObject({ screen: 'rooms', view: null });
    expect(kept.getItem(seatKey(ROOM))).toBeNull();
    expect(kept.getItem(LAST_ROOM_KEY)).toBeNull();
    expect(session.getItem(TAB_SEAT_KEY)).toBeNull();
  });

  it('prefers this tab own seat over the device latest one', () => {
    const other = '654321';
    const local = new MemoryStorage({
      [LAST_ROOM_KEY]: other,
      [seatKey(other)]: 'c'.repeat(48),
      [seatKey(ROOM)]: TOKEN,
    });
    const session = new MemoryStorage({ [TAB_SEAT_KEY]: ROOM });
    const identity = createIdentity({ local, session, newDeviceId: () => DEVICE });
    expect(identity.resume()).toEqual({ room: ROOM, token: TOKEN });
    session.removeItem(TAB_SEAT_KEY);
    expect(identity.resume()).toEqual({ room: other, token: 'c'.repeat(48) });
  });
});

describe('a new version (PLAY-14)', () => {
  it('keeps the current screen and reloads at the next screen change', () => {
    const { server, store, reloads, session } = setup({
      local: new MemoryStorage({ [LEGACY_ID_KEY]: '호스트' }),
    });
    server.last.accept();
    server.last.push({ type: 'welcome', version: 'build-b', deviceId: DEVICE });
    expect(store.getState()).toMatchObject({ screen: 'rooms', update: 'build-b' });
    expect(reloads).toEqual([]);

    // Staying on the same screen does not reload.
    store.getState().go('rooms');
    expect(reloads).toEqual([]);

    // The view would move to the room screen: the app reloads instead, keeping the screen.
    server.last.push({ type: 'view', view: lobbyView(ROOM, ['호스트']) });
    expect(reloads).toHaveLength(1);
    expect(store.getState().screen).toBe('rooms');
    expect(session.getItem(RELOAD_STAMP_KEY)).toBe('1000000');
  });

  it('does not reload for its own version', () => {
    const { server, store, reloads } = setup();
    server.last.accept();
    server.last.push({ type: 'welcome', version: VERSION, deviceId: DEVICE });
    server.last.push({ type: 'view', view: lobbyView(ROOM, ['호스트']) });
    expect(store.getState()).toMatchObject({ screen: 'room', update: null });
    expect(reloads).toEqual([]);
  });

  it('reloads a tab at most once in the guard window and then changes screens as usual', () => {
    const session = new MemoryStorage({ [RELOAD_STAMP_KEY]: String(1_000_000 - 1000) });
    const { server, store, reloads } = setup({ session });
    server.last.accept();
    server.last.push({ type: 'welcome', version: 'build-b', deviceId: DEVICE });
    server.last.push({ type: 'view', view: lobbyView(ROOM, ['호스트']) });
    expect(reloads).toEqual([]);
    expect(store.getState().screen).toBe('room');
  });
});

describe('room creation over HTTP', () => {
  it('keeps the creator seat, reconnects so hello resumes it, and shows the room', async () => {
    const state = lobbyView(ROOM, ['호스트']);
    const fetch: FetchLike = () =>
      Promise.resolve(new Response(JSON.stringify({ token: TOKEN, state }), { status: 201 }));
    const { server, store, client, local } = setup({ fetch });
    server.last.accept();
    server.last.push({ type: 'welcome', version: VERSION, deviceId: DEVICE });

    await client.create({ name: ' 호스트 ', title: '방', mode: 'casual' });
    expect(local.getItem(seatKey(ROOM))).toBe(TOKEN);
    expect(local.getItem(LEGACY_ID_KEY)).toBe('호스트');
    expect(store.getState()).toMatchObject({ screen: 'room', name: '호스트' });
    expect(store.getState().view?.code).toBe(ROOM);
    // A new socket opens and its hello resumes the created seat.
    expect(server.sockets).toHaveLength(2);
    server.last.accept();
    expect(server.last.sent).toEqual([
      { type: 'hello', deviceId: DEVICE, version: VERSION, resume: { room: ROOM, token: TOKEN } },
    ]);
  });

  it('sends room.join only on an open socket', () => {
    const { server, client } = setup();
    expect(client.join(ROOM, '손님')).toBe(false);
    server.last.accept();
    expect(client.join(ROOM, '손님')).toBe(true);
    expect(server.last.sent.at(-1)).toEqual({ type: 'room.join', room: ROOM, name: '손님' });
  });
});
