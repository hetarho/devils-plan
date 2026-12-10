import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type ServerMessage, serverMessageSchema } from '@archive/contracts';
import { serve } from '@hono/node-server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { WRONG_PASSWORD, createAdmin, hashAdminPassword } from '../admin.ts';
import { createApp } from '../app.ts';
import { memoryStore } from '../rooms/index.ts';
import { sequenceIds } from '../rooms/testing.ts';
import { WS_CONFIG, type WsConfig } from './config.ts';
import { type HubDeps, attachWebSocket, createHub, rawText } from './index.ts';

const VERSION = 'abc1234';
const PHONE = 'device-phone-0001';
const LAPTOP = 'device-laptop-0001';
const TABLET = 'device-tablet-0001';
const MOBILE = 'device-mobile-0001';
const TAB_X = 'tab-x-0000000001';
const TAB_Y = 'tab-y-0000000001';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup(config: WsConfig = WS_CONFIG, hubDeps: Partial<HubDeps> = {}) {
  const clock = { now: () => Date.now() };
  const store = memoryStore();
  const { app, lobby } = createApp({ clock, store, ids: sequenceIds(), version: VERSION });
  const hub = createHub({ lobby, version: VERSION, ...hubDeps });
  const server = await new Promise<Server>((resolve) => {
    const started = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, () => {
      resolve(started as Server);
    });
  });
  const sockets = attachWebSocket(server, hub, { clock, config });
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        sockets.close();
        server.close(() => {
          resolve();
        });
      }),
  );
  const { port } = server.address() as AddressInfo;
  const host = lobby.create({ title: '첫 방', name: '호스트' }, PHONE);
  return { url: `ws://127.0.0.1:${String(port)}${config.path}`, lobby, store, hub, host };
}

/** A test app: every message it receives, in order, checked against the contract. */
async function open(url: string, options: WebSocket.ClientOptions = {}) {
  const ws = new WebSocket(url, options);
  const inbox: ServerMessage[] = [];
  const waiting: (() => void)[] = [];
  ws.on('message', (data) => {
    inbox.push(serverMessageSchema.parse(JSON.parse(rawText(data))));
    waiting.splice(0).forEach((wake) => {
      wake();
    });
  });
  const closed = new Promise<void>((resolve) =>
    ws.on('close', () => {
      resolve();
    }),
  );
  await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
  cleanups.push(() => {
    ws.terminate();
  });
  let read = 0;
  const client = {
    ws,
    closed,
    send: (message: unknown) => {
      ws.send(JSON.stringify(message));
    },
    /** The next message not yet taken. */
    async next(): Promise<ServerMessage> {
      while (inbox.length <= read) await new Promise<void>((wake) => waiting.push(wake));
      const message = inbox[read];
      if (!message) throw new Error('no message');
      read += 1;
      return message;
    },
    /** Every message that arrived before a round trip, so nothing more is on its way. */
    async drain(): Promise<ServerMessage[]> {
      ws.send('ping?');
      const taken: ServerMessage[] = [];
      for (;;) {
        const message = await client.next();
        if (message.type === 'error' && message.request === undefined) return taken;
        taken.push(message);
      }
    },
    hello: (deviceId: string, resume?: { room: string; token: string }, tab?: string) => {
      client.send({
        type: 'hello',
        deviceId,
        version: VERSION,
        ...(tab && { tab }),
        ...(resume && { resume }),
      });
    },
  };
  return client;
}

const views = (messages: ServerMessage[]) =>
  messages.flatMap((message) => (message.type === 'view' ? [message.view] : []));

describe('WebSocket views', () => {
  it('sends each seated viewer its own whole view once after a change', async () => {
    const { url, host } = await setup();
    const resume = { room: host.room.code, token: host.token };

    const phone = await open(url);
    phone.hello(PHONE, resume);
    expect(await phone.next()).toEqual({ type: 'welcome', version: VERSION, deviceId: PHONE });
    expect(await phone.next()).toMatchObject({ type: 'view', view: { selfId: host.self.id } });

    const laptop = await open(url);
    laptop.hello(LAPTOP);
    laptop.send({ type: 'room.join', room: host.room.code, name: '손님' });
    const watcher = await open(url);
    watcher.hello(TABLET);

    const joined = await laptop.drain();
    expect(joined.map((message) => message.type)).toEqual(['welcome', 'seated', 'view']);
    const guestToken = (joined[1] as Extract<ServerMessage, { type: 'seated' }>).token;
    const guestId = views(joined)[0]?.selfId;
    expect(views(await phone.drain()).map((view) => view.players.length)).toEqual([2]);

    // A private answer stays with its seat.
    host.self.answer = 'host-secret';
    phone.send({ type: 'room.seat', slot: 3, occupied: true });

    const [hostView, ...hostRest] = views(await phone.drain());
    const guestMessages = await laptop.drain();
    const [guestView, ...guestRest] = views(guestMessages);
    expect(hostRest).toEqual([]);
    expect(guestRest).toEqual([]);
    expect(hostView).toMatchObject({ selfId: host.self.id, choice: 'host-secret' });
    expect(hostView?.players.map((player) => player.name)).toEqual(['호스트', '손님', '컴퓨터 1']);
    expect(guestView).toMatchObject({ selfId: guestId, choice: null });
    expect(guestView?.players).toEqual(hostView?.players);
    expect(JSON.stringify(guestMessages)).not.toContain('host-secret');
    expect(JSON.stringify(guestMessages)).not.toContain(host.token);

    // A connection that holds no seat in the room receives none of its views.
    const watched = await watcher.drain();
    expect(watched.map((message) => message.type)).toEqual(['welcome']);
    expect(JSON.stringify(watched)).not.toContain(guestToken);
  });

  it('resumes a seat by device and token, once per seat at a time (PLAY-13)', async () => {
    const { url, host } = await setup();
    const resume = { room: host.room.code, token: host.token };

    const first = await open(url);
    first.hello(PHONE, resume);
    expect(views(await first.drain())).toHaveLength(1);

    const second = await open(url);
    second.hello(PHONE, resume);
    expect(await second.drain()).toEqual([
      { type: 'welcome', version: VERSION, deviceId: PHONE },
      { type: 'seatHeld', room: host.room.code },
    ]);
    // The second tab enters as a new player on the same device.
    second.send({ type: 'room.join', room: host.room.code, name: '둘째 탭' });
    const [seated, view] = await second.drain();
    expect(seated).toMatchObject({ type: 'seated', room: host.room.code });
    expect(view?.type === 'view' && view.view.players.map((player) => player.name)).toEqual([
      '호스트',
      '둘째 탭',
    ]);

    const elsewhere = await open(url);
    elsewhere.hello(LAPTOP, resume);
    expect((await elsewhere.drain())[1]).toEqual({
      type: 'error',
      message: '방에 다시 입장해 주세요.',
      request: 'hello',
    });

    // Closing the tab frees the seat, and a reload receives the current view.
    first.ws.close();
    await first.closed;
    await second.drain();
    const reload = await open(url);
    reload.hello(PHONE, resume);
    const [, current] = await reload.drain();
    expect(current).toMatchObject({ type: 'view', view: { selfId: host.self.id } });
    expect(current?.type === 'view' && current.view.players).toHaveLength(2);
    expect(host.room.players).toHaveLength(2);

    // Leaving ends the resume.
    reload.send({ type: 'room.leave' });
    expect(await reload.drain()).toEqual([{ type: 'left', room: host.room.code }]);
    const after = await open(url);
    after.hello(PHONE, resume);
    expect((await after.drain())[1]).toMatchObject({ type: 'error', request: 'hello' });
  });

  it('hands a held seat to the same device and tab, and refuses another tab (PLAY-13)', async () => {
    const { url, host } = await setup();
    const resume = { room: host.room.code, token: host.token };

    const old = await open(url);
    old.hello(PHONE, resume, TAB_X);
    expect(views(await old.drain())).toHaveLength(1);

    const reload = await open(url);
    reload.hello(PHONE, resume, TAB_X);
    expect((await reload.drain()).map((message) => message.type)).toEqual(['welcome', 'view']);
    expect(await old.drain()).toEqual([{ type: 'seatHeld', room: host.room.code }]);
    old.send({ type: 'room.seat', slot: 3, occupied: true });
    expect(await old.drain()).toEqual([
      { type: 'error', message: '방에 다시 입장해 주세요.', request: 'room.seat' },
    ]);
    reload.send({ type: 'room.seat', slot: 3, occupied: true });
    expect(views(await reload.drain())).toHaveLength(1);

    // Another tab ID, or none, still gets seatHeld while the holder stays connected.
    for (const tab of [TAB_Y, undefined]) {
      const other = await open(url);
      other.hello(PHONE, resume, tab);
      expect(await other.drain()).toEqual([
        { type: 'welcome', version: VERSION, deviceId: PHONE },
        { type: 'seatHeld', room: host.room.code },
      ]);
    }
    expect(await reload.drain()).toEqual([]);
  });

  it('answers ping before and after hello with pong only', async () => {
    const { url, host } = await setup();
    const app = await open(url);
    app.send({ type: 'ping' });
    expect(await app.drain()).toEqual([{ type: 'pong' }]);
    app.hello(PHONE, { room: host.room.code, token: host.token }, TAB_X);
    await app.drain();
    app.send({ type: 'ping' });
    expect(await app.drain()).toEqual([{ type: 'pong' }]);
  });

  it('refuses a request that throws unexpectedly and keeps serving others', async () => {
    const log = vi.fn();
    const { url, host } = await setup(WS_CONFIG, {
      log,
      handlers: {
        'game.draft': () => {
          throw new Error('boom');
        },
      },
    });
    const resume = { room: host.room.code, token: host.token };
    const phone = await open(url);
    phone.hello(PHONE, resume);
    await phone.drain();
    const laptop = await open(url);
    laptop.hello(LAPTOP);
    laptop.send({ type: 'room.join', room: host.room.code, name: '손님' });
    await laptop.drain();
    await phone.drain();

    phone.send({ type: 'game.draft', gameIndex: 0, round: 0, value: 1 });
    const failed = await phone.drain();
    expect(failed[0]).toEqual({
      type: 'error',
      message: '요청을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.',
      request: 'game.draft',
    });
    // The room is shown once more; it can still be shown, so it stays open (ARCH-8).
    expect(failed.slice(1).map((message) => message.type)).toEqual(['view']);
    expect(views(await laptop.drain())).toHaveLength(1);
    expect(log).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith(
      'request failed',
      { request: 'game.draft', room: host.room.code },
      expect.any(Error),
    );

    phone.send({ type: 'room.seat', slot: 3, occupied: true });
    expect(views(await laptop.drain())).toHaveLength(1);
    expect(views(await phone.drain())).toHaveLength(1);
  });

  it('drops a socket that stops answering pings and frees its seat', async () => {
    const { url, host, hub } = await setup({ ...WS_CONFIG, pingMs: 20, deadMs: 60 });
    const resume = { room: host.room.code, token: host.token };
    const silent = await open(url, { autoPong: false });
    silent.hello(PHONE, resume);
    await silent.next();
    await silent.next();
    await silent.closed;

    const reload = await open(url);
    reload.hello(PHONE, resume);
    expect((await reload.drain()).map((message) => message.type)).toEqual(['welcome', 'view']);
    expect(hub.size()).toBe(1);
  });
});

describe('WebSocket handshake and contract', () => {
  it('welcomes with the build version and refuses messages outside the contract', async () => {
    const { url, host, store } = await setup();
    const app = await open(url);
    app.send({ type: 'room.seat', slot: 2, occupied: true });
    expect(await app.next()).toMatchObject({ type: 'error', request: 'room.seat' });

    app.hello(PHONE, { room: host.room.code, token: host.token });
    expect(await app.next()).toEqual({ type: 'welcome', version: VERSION, deviceId: PHONE });
    await app.next();
    const before = JSON.stringify(store.get(host.room.code));

    for (const bad of [
      'not json',
      { type: 'room.fly' },
      { type: 'room.seat', slot: 99, occupied: true },
      { type: 'room.seat', slot: 2, occupied: 'yes' },
      { type: 'room.join', room: 'abc', name: '' },
    ]) {
      if (typeof bad === 'string') app.ws.send(bad);
      else app.send(bad);
      expect(await app.next()).toEqual({ type: 'error', message: '요청 값을 읽을 수 없습니다.' });
    }
    expect(JSON.stringify(store.get(host.room.code))).toBe(before);

    // A valid request the room refuses answers with its reason and changes nothing either.
    app.send({ type: 'room.seat', slot: 1, occupied: true });
    expect(await app.next()).toEqual({
      type: 'error',
      message: '이미 참가자가 있는 자리예요.',
      request: 'room.seat',
    });
    expect(JSON.stringify(store.get(host.room.code))).toBe(before);
    expect(await app.drain()).toEqual([]);
  });

  it('closes upgrades on other paths', async () => {
    const { url } = await setup();
    await expect(open(url.replace('/ws', '/other'))).rejects.toThrow();
  });
});

describe('WebSocket admin status (ADMIN-1, ARCH-14)', () => {
  const PASSWORD = 'test-only-password';

  async function adminSetup(admin: Partial<HubDeps> = {}) {
    const passwordHash = await hashAdminPassword(PASSWORD, { N: 1024 });
    const log = vi.fn();
    const checker = createAdmin({ passwordHash, clock: { now: () => Date.now() }, log });
    const ready = await setup(WS_CONFIG, { admin: checker, log, ...admin });
    return { ...ready, checker, log, passwordHash };
  }

  it('logs in with the password, answers a token and logs out', async () => {
    const { url, checker } = await adminSetup();
    const app = await open(url);
    app.hello(PHONE);
    expect((await app.next()).type).toBe('welcome');

    app.send({ type: 'admin.login', password: 'wrong' });
    expect(await app.next()).toEqual({
      type: 'error',
      message: WRONG_PASSWORD,
      request: 'admin.login',
    });
    app.send({ type: 'admin.login', password: PASSWORD });
    expect(await app.next()).toEqual({
      type: 'admin',
      admin: true,
      token: checker.tokenFor(PHONE),
    });
    app.send({ type: 'admin.logout' });
    expect(await app.next()).toEqual({ type: 'admin', admin: false });
  });

  it("makes a hello with the device ID's own token admin, and nobody else", async () => {
    const { url, checker, passwordHash } = await adminSetup();
    const token = checker.tokenFor(PHONE);
    const hello = async (deviceId: string, admin: string) => {
      const app = await open(url);
      app.send({ type: 'hello', deviceId, version: VERSION, admin });
      return app;
    };

    const owner = await hello(PHONE, token);
    expect(await owner.next()).toEqual({
      type: 'welcome',
      version: VERSION,
      deviceId: PHONE,
      admin: true,
    });
    const otherDevice = await hello(LAPTOP, token);
    expect(await otherDevice.next()).toEqual({
      type: 'welcome',
      version: VERSION,
      deviceId: LAPTOP,
    });
    const forged = await hello(PHONE, `${token.slice(0, 42)}${token.endsWith('A') ? 'B' : 'A'}`);
    expect(await forged.next()).toEqual({ type: 'welcome', version: VERSION, deviceId: PHONE });

    const replaced = createAdmin({
      passwordHash: await hashAdminPassword('another-test-password', { N: 1024 }),
      clock: { now: () => Date.now() },
      log: vi.fn(),
    });
    expect(replaced.verifyToken(PHONE, token)).toBe(false);
    expect(passwordHash).not.toContain(PASSWORD);
  });

  it('keeps a token connection admin in its seat and changes the mode only outside a room', async () => {
    const { url, checker, hub, host } = await adminSetup();
    const app = await open(url);
    app.send({
      type: 'hello',
      deviceId: PHONE,
      version: VERSION,
      admin: checker.tokenFor(PHONE),
      resume: { room: host.room.code, token: host.token },
    });
    await app.drain();
    expect(hub.isAdmin(host)).toBe(true);

    // Inside a room the admin mode cannot change.
    app.send({ type: 'admin.logout' });
    expect(await app.next()).toMatchObject({ type: 'error', request: 'admin.logout' });
    expect(hub.isAdmin(host)).toBe(true);

    app.send({ type: 'room.leave' });
    await app.drain();
    app.send({ type: 'admin.logout' });
    expect(await app.next()).toEqual({ type: 'admin', admin: false });
  });

  it('accepts an AI seat choice from an admin host only (ADMIN-2)', async () => {
    const { url, checker, lobby, host } = await adminSetup();
    lobby.setSeat(host, { slot: 2, occupied: true });
    const resume = { room: host.room.code, token: host.token };
    const seatTwo = (messages: ServerMessage[]) => views(messages).at(-1)?.players[1];

    const plain = await open(url);
    plain.send({ type: 'hello', deviceId: PHONE, version: VERSION, resume });
    await plain.drain();
    plain.send({ type: 'room.botLevel', slot: 2, difficulty: 'ai-jev' });
    expect(await plain.next()).toEqual({
      type: 'error',
      message: '관리자만 AI를 고를 수 있어요.',
      request: 'room.botLevel',
    });
    expect(host.room.players[1]?.botAi).toBeUndefined();
    plain.send({ type: 'room.botLevel', slot: 2, difficulty: 'hard' });
    expect(seatTwo(await plain.drain())).toMatchObject({ botDifficulty: 'hard' });
    plain.ws.close();
    await plain.closed;

    const admin = await open(url);
    admin.send({
      type: 'hello',
      deviceId: PHONE,
      version: VERSION,
      admin: checker.tokenFor(PHONE),
      resume,
    });
    await admin.drain();
    admin.send({ type: 'room.botLevel', difficulty: 'ai-jev' });
    expect(await admin.next()).toEqual({
      type: 'error',
      message: 'AI는 봇 자리마다 골라 주세요.',
      request: 'room.botLevel',
    });
    admin.send({ type: 'room.botLevel', slot: 2, difficulty: 'ai-pplx' });
    expect(seatTwo(await admin.drain())).toMatchObject({ botAi: 'ai-pplx', botDifficulty: 'hard' });
  });

  it('sends a notice to the admin connections of the room only (ADMIN-4)', async () => {
    const { url, checker, hub, lobby, host } = await adminSetup();
    const resume = { room: host.room.code, token: host.token };
    const admin = await open(url);
    admin.send({
      type: 'hello',
      deviceId: PHONE,
      version: VERSION,
      admin: checker.tokenFor(PHONE),
      resume,
    });
    const guest = await open(url);
    guest.hello(LAPTOP);
    guest.send({ type: 'room.join', room: host.room.code, name: '손님' });
    // An admin in another room is no part of this one.
    const other = lobby.create({ title: '다른 방', name: '이웃' }, TABLET);
    const neighbour = await open(url);
    neighbour.send({
      type: 'hello',
      deviceId: TABLET,
      version: VERSION,
      admin: checker.tokenFor(TABLET),
      resume: { room: other.room.code, token: other.token },
    });
    await admin.drain();
    await guest.drain();
    await neighbour.drain();

    hub.notifyAdmins(host.room, 'AI 키 없음 — 기본 봇으로 둠');
    expect(await admin.drain()).toEqual([{ type: 'notice', text: 'AI 키 없음 — 기본 봇으로 둠' }]);
    expect(await guest.drain()).toEqual([]);
    expect(await neighbour.drain()).toEqual([]);
  });

  it('closes a waiting room for an admin and tells everyone in it (ADMIN-6)', async () => {
    const { url, checker, lobby, host, log } = await adminSetup();
    const resume = { room: host.room.code, token: host.token };
    const hostApp = await open(url);
    hostApp.hello(PHONE, resume);
    const guest = await open(url);
    guest.hello(LAPTOP);
    guest.send({ type: 'room.join', room: host.room.code, name: '손님' });
    const guestSeat = await (async () => {
      for (const message of await guest.drain()) if (message.type === 'seated') return message;
      throw new Error('not seated');
    })();
    const admin = await open(url);
    admin.send({
      type: 'hello',
      deviceId: TABLET,
      version: VERSION,
      admin: checker.tokenFor(TABLET),
    });
    await hostApp.drain();
    await admin.drain();

    admin.send({ type: 'admin.closeRoom', room: host.room.code });
    const closed = { type: 'closed', room: host.room.code };
    expect(await admin.drain()).toEqual([closed]);
    expect(await hostApp.drain()).toEqual([closed]);
    expect(await guest.drain()).toEqual([closed]);
    expect(lobby.list()).toEqual([]);
    expect(log).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith('room closed by admin', { room: host.room.code });
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).not.toContain(host.token);
    expect(logged).not.toContain(guestSeat.token);
    expect(logged).not.toContain(checker.tokenFor(TABLET));
    expect(logged).not.toContain(PASSWORD);

    // Seats hold nothing: a resume and a join both meet the missing-room notice.
    const missing = '방을 찾을 수 없습니다. 방 코드를 확인해 주세요.';
    const back = await open(url);
    back.hello(PHONE, resume);
    expect(await back.drain()).toEqual([
      { type: 'welcome', version: VERSION, deviceId: PHONE },
      { type: 'error', message: missing, request: 'hello' },
    ]);
    const late = await open(url);
    late.hello(MOBILE);
    await late.drain();
    late.send({ type: 'room.join', room: host.room.code, name: '늦은 손님' });
    expect(await late.next()).toEqual({ type: 'error', message: missing, request: 'room.join' });
  });

  it('closes the room an admin sits in and tells that admin once', async () => {
    const { url, checker, lobby, host } = await adminSetup();
    const admin = await open(url);
    admin.send({
      type: 'hello',
      deviceId: PHONE,
      version: VERSION,
      admin: checker.tokenFor(PHONE),
      resume: { room: host.room.code, token: host.token },
    });
    await admin.drain();
    admin.send({ type: 'admin.closeRoom', room: host.room.code });
    expect(await admin.drain()).toEqual([{ type: 'closed', room: host.room.code }]);
    expect(lobby.list()).toEqual([]);
  });

  it('refuses a close from a connection that is not admin, seated or not', async () => {
    const { url, lobby, host } = await adminSetup();
    const seated = await open(url);
    seated.hello(PHONE, { room: host.room.code, token: host.token });
    await seated.drain();
    seated.send({ type: 'admin.closeRoom', room: host.room.code });
    expect(await seated.next()).toEqual({
      type: 'error',
      message: '관리자만 할 수 있어요.',
      request: 'admin.closeRoom',
    });
    const stranger = await open(url);
    stranger.hello(LAPTOP);
    await stranger.drain();
    stranger.send({ type: 'admin.closeRoom', room: host.room.code });
    expect(await stranger.next()).toMatchObject({ type: 'error', request: 'admin.closeRoom' });
    expect(lobby.list()).toHaveLength(1);
    expect(host.room.players).toHaveLength(1);
    expect(await seated.drain()).toEqual([]);
  });

  it('answers a missing room code and a practice room code with the same notice', async () => {
    const { url, checker, lobby } = await adminSetup();
    const practice = lobby.create({ title: '연습', name: '나', mode: 'practice' }, LAPTOP);
    const admin = await open(url);
    admin.send({
      type: 'hello',
      deviceId: TABLET,
      version: VERSION,
      admin: checker.tokenFor(TABLET),
    });
    await admin.drain();
    admin.send({ type: 'admin.closeRoom', room: '000000' });
    const missing = await admin.next();
    expect(missing).toMatchObject({ type: 'error', request: 'admin.closeRoom' });
    admin.send({ type: 'admin.closeRoom', room: practice.room.code });
    expect(await admin.next()).toEqual(missing);
    expect(practice.room.players).toHaveLength(1);
  });

  it('never puts the password in a reply or a log line', async () => {
    const throwing = {
      tokenFor: () => 'x',
      verifyToken: () => false,
      login: () => Promise.reject(new Error('boom')),
    };
    const { url, log } = await adminSetup({ admin: throwing });
    const app = await open(url);
    app.hello(PHONE);
    await app.next();
    app.send({ type: 'admin.login', password: PASSWORD });
    const reply = await app.next();
    expect(reply).toMatchObject({ type: 'error', request: 'admin.login' });
    expect(JSON.stringify(reply)).not.toContain(PASSWORD);
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toContain(PASSWORD);
    expect(log).toHaveBeenCalledWith(
      'request failed',
      { request: 'admin.login', room: null },
      expect.any(Error),
    );
  });

  it('refuses admin messages before hello and when no admin check is set', async () => {
    const { url } = await setup();
    const app = await open(url);
    app.send({ type: 'admin.login', password: PASSWORD });
    expect(await app.next()).toMatchObject({ type: 'error', request: 'admin.login' });
    app.hello(PHONE);
    await app.next();
    app.send({ type: 'admin.login', password: PASSWORD });
    expect(await app.next()).toMatchObject({ type: 'error', request: 'admin.login' });
  });
});
