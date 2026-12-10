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
  TAB,
  TOKEN,
} from './fake-server.ts';
import {
  ADMIN_KEY,
  DEVICE_KEY,
  LAST_ROOM_KEY,
  LEGACY_ID_KEY,
  TAB_ID_KEY,
  TAB_SEAT_KEY,
  createIdentity,
  seatKey,
} from './identity.ts';
import type { FetchLike } from './rooms-api.ts';
import { DRAW_FAULT, ROOM_FAULT, createSession } from './session.ts';
import { reconnectDelay } from './socket.ts';
import { RELOAD_STAMP_KEY, createReloader } from './version.ts';

const VERSION = 'build-a';

function setup({
  local = new MemoryStorage(),
  session = new MemoryStorage(),
  now = 1_000_000,
  reloaded = false,
  fetch,
}: {
  local?: MemoryStorage;
  session?: MemoryStorage;
  now?: number;
  reloaded?: boolean;
  fetch?: FetchLike;
} = {}) {
  const server = new FakeServer();
  const timers = new ManualTimers();
  const reloads: number[] = [];
  let tabs = 0;
  const identity = createIdentity({
    local,
    session,
    newDeviceId: () => DEVICE,
    reloaded,
    newTabId: () => (tabs++ === 0 ? TAB : `${TAB}-renewed${String(tabs)}`),
  });
  const store = createAppStore({
    deviceId: identity.deviceId(),
    name: identity.name(),
    resuming: identity.resume() !== null,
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
      {
        type: 'hello',
        deviceId: DEVICE,
        tab: TAB,
        version: VERSION,
        resume: { room: ROOM, token: TOKEN },
      },
    ]);
  });

  it('creates and keeps a device ID, and sends no resume without a saved seat', () => {
    const local = new MemoryStorage();
    const { server } = setup({ local });
    server.last.accept();
    expect(server.last.sent).toEqual([
      { type: 'hello', deviceId: DEVICE, tab: TAB, version: VERSION },
    ]);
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
      {
        type: 'hello',
        deviceId: DEVICE,
        tab: TAB,
        version: VERSION,
        resume: { room: ROOM, token: TOKEN },
      },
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
    expect(store.getState().screen).toBe('room');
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
    const identity = createIdentity({
      local,
      session,
      newDeviceId: () => DEVICE,
      reloaded: false,
    });
    expect(identity.resume()).toEqual({ room: ROOM, token: TOKEN });
    session.removeItem(TAB_SEAT_KEY);
    expect(identity.resume()).toEqual({ room: other, token: 'c'.repeat(48) });
  });

  it('resumes each tab own seat when two tabs of one browser sit in the same room', () => {
    // One browser: the tabs share localStorage, each keeps its own sessionStorage (PLAY-13).
    const local = new MemoryStorage();
    const first = new MemoryStorage();
    const second = new MemoryStorage();
    const host = 'b'.repeat(48);
    const tab = (session: MemoryStorage) =>
      createIdentity({ local, session, newDeviceId: () => DEVICE, reloaded: true });
    tab(first).seated({ room: ROOM, token: host });
    tab(second).seated({ room: ROOM, token: TOKEN });
    // The seat that sat down first comes back to its own seat on a reload, not to the later one.
    expect(tab(first).resume()).toEqual({ room: ROOM, token: host });
    expect(tab(second).resume()).toEqual({ room: ROOM, token: TOKEN });
    // A new tab takes the device's latest seat.
    expect(tab(new MemoryStorage()).resume()).toEqual({ room: ROOM, token: TOKEN });
    // One tab leaving keeps the other's resume.
    tab(second).forget(ROOM);
    expect(tab(first).resume()).toEqual({ room: ROOM, token: host });
    tab(first).forget(ROOM);
    expect(tab(first).resume()).toBeNull();
  });
});

describe('the tab ID (ARCH-8, PLAY-13)', () => {
  const STORED = 'stored-tab-0123456789';

  it('keeps the stored tab ID across a reload and sends it in hello', () => {
    const session = new MemoryStorage({ [TAB_ID_KEY]: STORED });
    const { server } = setup({ session, reloaded: true });
    server.last.accept();
    expect(server.last.sent).toEqual([
      { type: 'hello', deviceId: DEVICE, tab: STORED, version: VERSION },
    ]);
    expect(session.getItem(TAB_ID_KEY)).toBe(STORED);
  });

  it('makes and stores a new tab ID on any other load, or when the stored one is invalid', () => {
    const copied = new MemoryStorage({ [TAB_ID_KEY]: STORED });
    setup({ session: copied, reloaded: false });
    expect(copied.getItem(TAB_ID_KEY)).toBe(TAB);

    const invalid = new MemoryStorage({ [TAB_ID_KEY]: 'short' });
    setup({ session: invalid, reloaded: true });
    expect(invalid.getItem(TAB_ID_KEY)).toBe(TAB);

    const missing = new MemoryStorage();
    const { server } = setup({ session: missing, reloaded: true });
    expect(missing.getItem(TAB_ID_KEY)).toBe(TAB);
    server.last.accept();
    expect(server.last.sent[0]).toMatchObject({ type: 'hello', tab: TAB });
  });

  it('renews the tab ID when the seat is held, so the next hello does not take it back', () => {
    const local = new MemoryStorage({ [LAST_ROOM_KEY]: ROOM, [seatKey(ROOM)]: TOKEN });
    const session = new MemoryStorage({ [TAB_SEAT_KEY]: ROOM });
    const { server, timers, store } = setup({ local, session, reloaded: true });
    server.last.accept();
    server.last.push({ type: 'seatHeld', room: ROOM });
    expect(store.getState()).toMatchObject({ screen: 'entry', entryRoom: ROOM });
    const renewed = session.getItem(TAB_ID_KEY);
    expect(renewed).not.toBe(TAB);
    expect(renewed).not.toBeNull();

    server.last.drop();
    timers.flush();
    server.last.accept();
    expect(server.last.sent[0]).toMatchObject({ type: 'hello', tab: renewed });
  });
});

describe('the first screen (PLAY-13)', () => {
  it('shows the room screen without a view while a seat resumes, and the room list when refused', () => {
    const local = new MemoryStorage({
      [LEGACY_ID_KEY]: '호스트',
      [LAST_ROOM_KEY]: ROOM,
      [seatKey(ROOM)]: TOKEN,
    });
    const { server, store } = setup({ local });
    expect(store.getState()).toMatchObject({ screen: 'room', view: null });
    server.last.accept();
    server.last.push({ type: 'error', message: '방에 다시 입장해 주세요.', request: 'hello' });
    expect(store.getState()).toMatchObject({
      screen: 'rooms',
      view: null,
      notice: '방에 다시 입장해 주세요.',
    });
  });

  it('leaves the resume screen on the first view', () => {
    const local = new MemoryStorage({ [LAST_ROOM_KEY]: ROOM, [seatKey(ROOM)]: TOKEN });
    const { server, store } = setup({ local });
    server.last.accept();
    server.last.push({ type: 'view', view: lobbyView(ROOM, ['호스트']) });
    expect(store.getState()).toMatchObject({ screen: 'room' });
    expect(store.getState().view?.code).toBe(ROOM);
  });

  it('stays on the room list with a saved name and the entry without one, with no seat to resume', () => {
    const named = setup({ local: new MemoryStorage({ [LEGACY_ID_KEY]: '호스트' }) });
    expect(named.store.getState().screen).toBe('rooms');
    expect(setup().store.getState().screen).toBe('entry');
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
      {
        type: 'hello',
        deviceId: DEVICE,
        tab: TAB,
        version: VERSION,
        resume: { room: ROOM, token: TOKEN },
      },
    ]);
  });

  it('sends room.join only on an open socket', () => {
    const { server, client } = setup();
    expect(client.join(ROOM, '손님')).toBe(false);
    server.last.accept();
    expect(client.join(ROOM, '손님')).toBe(true);
    expect(server.last.sent.at(-1)).toEqual({ type: 'room.join', room: ROOM, name: '손님' });
  });

  it('shows a notice message through the short notice', () => {
    const { server, store } = setup();
    server.last.accept();
    server.last.push({ type: 'notice', text: 'AI 키 없음 — 기본 봇으로 둠' });
    expect(store.getState().notice).toBe('AI 키 없음 — 기본 봇으로 둠');
  });

  it('closes a room: the seated tab returns to the list, another keeps its screen (ADMIN-6)', () => {
    const { server, store, client, local } = setup();
    server.last.accept();
    client.join(ROOM, '호스트');
    server.last.push({ type: 'seated', room: ROOM, token: TOKEN });
    server.last.push({ type: 'view', view: lobbyView(ROOM, ['호스트']) });
    server.last.push({ type: 'closed', room: ROOM });
    expect(store.getState()).toMatchObject({
      screen: 'rooms',
      view: null,
      notice: '관리자가 방을 닫았어요.',
      roomsStamp: 1,
    });
    expect(local.getItem(seatKey(ROOM))).toBeNull();
    server.last.push({ type: 'closed', room: '654321' });
    expect(store.getState()).toMatchObject({
      screen: 'rooms',
      notice: '방을 닫았어요.',
      roomsStamp: 2,
    });
  });

  it('returns to the room list when its room fails, seated or still resuming it (ARCH-8)', () => {
    const { server, store, client, local } = setup();
    server.last.accept();
    client.join(ROOM, '호스트');
    server.last.push({ type: 'seated', room: ROOM, token: TOKEN });
    server.last.push({ type: 'view', view: lobbyView(ROOM, ['호스트']) });
    server.last.push({ type: 'closed', room: ROOM, reason: 'fault' });
    expect(store.getState()).toMatchObject({ screen: 'rooms', view: null, notice: ROOM_FAULT });
    expect(local.getItem(seatKey(ROOM))).toBeNull();

    // A reload that resumes a failed room has no view of it yet and still leaves the room screen.
    const saved = new MemoryStorage({ [LAST_ROOM_KEY]: ROOM, [seatKey(ROOM)]: TOKEN });
    const resumed = setup({ local: saved });
    expect(resumed.store.getState().screen).toBe('room');
    resumed.server.last.accept();
    resumed.server.last.push({ type: 'welcome', version: VERSION, deviceId: DEVICE });
    resumed.server.last.push({ type: 'closed', room: ROOM, reason: 'fault' });
    expect(resumed.store.getState()).toMatchObject({ screen: 'rooms', notice: ROOM_FAULT });
    expect(saved.getItem(seatKey(ROOM))).toBeNull();
  });

  it('leaves a room whose screen failed to draw and ignores its late views (ARCH-8)', () => {
    const { server, store, client, local } = setup();
    server.last.accept();
    client.join(ROOM, '호스트');
    server.last.push({ type: 'seated', room: ROOM, token: TOKEN });
    server.last.push({ type: 'view', view: lobbyView(ROOM, ['호스트']) });
    client.abandon();
    expect(server.last.sent.at(-1)).toEqual({ type: 'room.leave' });
    expect(store.getState()).toMatchObject({ screen: 'rooms', view: null, notice: DRAW_FAULT });
    expect(local.getItem(seatKey(ROOM))).toBeNull();
    // A view already on its way does not bring the room screen back; the server's `left` ends it.
    server.last.push({ type: 'view', view: lobbyView(ROOM, ['호스트']) });
    expect(store.getState()).toMatchObject({ screen: 'rooms', view: null });
    server.last.push({ type: 'left', room: ROOM });
    // Joining the room again shows it as usual.
    client.join(ROOM, '호스트');
    server.last.push({ type: 'seated', room: ROOM, token: TOKEN });
    server.last.push({ type: 'view', view: lobbyView(ROOM, ['호스트']) });
    expect(store.getState().screen).toBe('room');
  });

  it('sends admin.closeRoom with the room code (ADMIN-6)', () => {
    const { server, client } = setup();
    server.last.accept();
    client.closeRoom(ROOM);
    expect(server.last.sent.at(-1)).toEqual({ type: 'admin.closeRoom', room: ROOM });
  });

  describe('admin mode', () => {
    const ADMIN = 'A'.repeat(43);

    it('logs in with the password, keeps only the token and logs out', () => {
      const { server, store, client, local } = setup();
      server.last.accept();
      server.last.push({ type: 'welcome', version: VERSION, deviceId: DEVICE });
      expect(store.getState().admin).toBe(false);
      client.adminLogin('secret-pw');
      expect(server.last.sent.at(-1)).toEqual({ type: 'admin.login', password: 'secret-pw' });
      server.last.push({ type: 'admin', admin: true, token: ADMIN });
      expect(store.getState().admin).toBe(true);
      expect(local.getItem(ADMIN_KEY)).toBe(ADMIN);
      // The password reaches neither the store nor any storage.
      expect(JSON.stringify(store.getState())).not.toContain('secret-pw');
      expect([...local.items.values()].join()).not.toContain('secret-pw');

      client.adminLogout();
      expect(server.last.sent.at(-1)).toEqual({ type: 'admin.logout' });
      expect(local.getItem(ADMIN_KEY)).toBeNull();
      server.last.push({ type: 'admin', admin: false });
      expect(store.getState().admin).toBe(false);
    });

    it('shows a wrong password notice and stays a player', () => {
      const { server, store, client, local } = setup();
      server.last.accept();
      client.adminLogin('wrong');
      server.last.push({
        type: 'error',
        message: '비밀번호가 맞지 않아요.',
        request: 'admin.login',
      });
      expect(store.getState().notice).toBe('비밀번호가 맞지 않아요.');
      expect(store.getState().admin).toBe(false);
      expect(local.getItem(ADMIN_KEY)).toBeNull();
    });

    it('sends the stored token in hello and drops a refused one', () => {
      const local = new MemoryStorage({ [DEVICE_KEY]: DEVICE, [ADMIN_KEY]: ADMIN });
      const { server, store } = setup({ local });
      server.last.accept();
      expect(server.last.sent[0]).toMatchObject({ type: 'hello', admin: ADMIN });
      server.last.push({ type: 'welcome', version: VERSION, deviceId: DEVICE, admin: true });
      expect(store.getState().admin).toBe(true);
      expect(local.getItem(ADMIN_KEY)).toBe(ADMIN);

      const second = new MemoryStorage({ [DEVICE_KEY]: DEVICE, [ADMIN_KEY]: ADMIN });
      const other = setup({ local: second });
      other.server.last.accept();
      other.server.last.push({ type: 'welcome', version: VERSION, deviceId: DEVICE, admin: false });
      expect(other.store.getState().admin).toBe(false);
      expect(second.getItem(ADMIN_KEY)).toBeNull();
    });
  });
});
