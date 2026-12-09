import { fileURLToPath } from 'node:url';
import type { RoomView, ServerMessage } from '@archive/contracts';
import { type AnyEngine, GAME_IDS, type GameEngine } from '@archive/engine';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { describe, expect, it, vi } from 'vitest';
import { manualTimerClock } from '../match/testing.ts';
import { type ModeRoom, composeServer } from '../modes/index.ts';
import { ROOM_LIMITS, type Room } from '../rooms/index.ts';
import { sequenceIds } from '../rooms/testing.ts';
import { rooms, seats } from './schema.ts';
import { pgStore } from './store.ts';

// Rooms in PostgreSQL (ARCH-9) against in-process PGlite with the committed migrations: every change
// reaches the room's row, and a server started on the same database restores its rooms, their timers
// and their seats.

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

// Each test boots its own PGlite and applies the migrations: about 3 s alone, over the 5 s default while
// the whole workspace runs in parallel.
const PGLITE_TIMEOUT = 30_000;

async function database() {
  const db = drizzle(new PGlite());
  await migrate(db, { migrationsFolder });
  return db;
}

type Db = Awaited<ReturnType<typeof database>>;

// A one-seat game a computer finishes a second after it opens: its deadline is the room's timer.
interface Sim {
  botAt: number;
  result: { scores: number[] } | null;
}
const BOT_MS = 1_000;
const step = (state: Sim) => ({ state, deadline: state.result ? null : state.botAt });
const fake: GameEngine<Sim, { type: string }, object, unknown> = {
  id: 'fake',
  version: 1,
  create: (_options, _seed, seats, now) =>
    step({ botAt: now + BOT_MS, result: seats.length > 0 ? null : { scores: [] } }),
  act: () => ({ reason: '기다려 주세요.' }),
  advance: (state, now) =>
    step(now < state.botAt ? state : { ...state, result: { scores: state.result?.scores ?? [1] } }),
  leave: (state) => step(state),
  view: (state) => ({ phase: state.result ? 'finished' : 'play' }),
};
const engines = new Map<string, AnyEngine>(
  GAME_IDS.map((id) => [id, fake as unknown as AnyEngine]),
);

const START = 1_800_000_000_000;
const DEVICE = 'device-0000000001';

async function boot(db: Db, now: number) {
  const clock = manualTimerClock(now);
  const store = await pgStore(db, { clock });
  const server = composeServer({
    clock,
    store,
    ids: sequenceIds(),
    version: 'test',
    engines,
    random: () => 7,
    matchId: () => 'match-1',
  });
  function connect(resume?: { room: string; token: string }) {
    const inbox: ServerMessage[] = [];
    const connection = server.hub.connect({ send: (message) => inbox.push(message) });
    const send = (message: object) => {
      connection.receive(JSON.stringify(message));
    };
    send({ type: 'hello', deviceId: DEVICE, version: 'test', ...(resume && { resume }) });
    const last = (): RoomView | undefined =>
      inbox.flatMap((message) => (message.type === 'view' ? [message.view] : [])).at(-1);
    return { inbox, send, last };
  }
  return { clock, store, server, connect };
}

const row = async (db: Db, code: string) =>
  (
    await db
      .select()
      .from(rooms)
      .where(sql`${rooms.code} = ${code}`)
  )[0];

describe('migrations', { timeout: PGLITE_TIMEOUT }, () => {
  it('create the tables on an empty database and leave an up-to-date one as it is', async () => {
    const db = await database();
    await migrate(db, { migrationsFolder });
    const applied = await db.execute(
      sql`select count(*)::int as n from drizzle.__drizzle_migrations`,
    );
    expect(applied.rows).toEqual([{ n: 1 }]);
    const tables = await db.execute(
      sql`select table_name from information_schema.tables where table_schema = 'public' order by 1`,
    );
    expect(tables.rows).toEqual([{ table_name: 'rooms' }, { table_name: 'seats' }]);
  });
});

describe('PostgreSQL store', { timeout: PGLITE_TIMEOUT }, () => {
  it('writes each change to the room row, once per turn however often the room changes', async () => {
    const db = await database();
    const { store, server, connect } = await boot(db, START);
    const host = server.lobby.create({ title: '저장 방', name: '호스트' }, DEVICE);
    const { room } = host;
    await store.flush();
    expect((await row(db, room.code))?.state).toEqual(JSON.parse(JSON.stringify(room)));
    expect(await db.select().from(seats)).toEqual([
      { token: host.token, room: room.code, seat: 1, device: DEVICE },
    ]);

    const transaction = vi.spyOn(db, 'transaction');
    const a = connect({ room: room.code, token: host.token });
    a.send({ type: 'room.start', game: 'cube-count' });
    store.set(room);
    store.set(room);
    expect(transaction).not.toHaveBeenCalled();
    await store.flush();
    expect(transaction).toHaveBeenCalledTimes(1);
    const saved = (await row(db, room.code))?.state as ModeRoom | undefined;
    expect(saved?.stage).toBe('question');
    expect(saved?.match).toMatchObject({ gameId: 'cube-count', deadline: START + BOT_MS });
  });

  it('restores the rooms younger than the idle limit with their timers and seats', async () => {
    const db = await database();
    const first = await boot(db, START);
    const host = first.server.lobby.create({ title: '재시작 방', name: '호스트' }, DEVICE);
    const code = host.room.code;
    first
      .connect({ room: code, token: host.token })
      .send({ type: 'room.start', game: 'cube-count' });
    // A tournament room waiting on a token holder, and a room idle past the limit.
    const waiting = {
      ...structuredClone(host.room),
      code: '200000',
      stage: 'interlude',
      settings: { ...host.room.settings, mode: 'tournament' },
      players: [],
      tokenDueAt: START + ROOM_LIMITS.idleMs,
    } as unknown as Room;
    delete (waiting as ModeRoom).match;
    first.store.set(waiting);
    first.store.set({ ...structuredClone(waiting), code: '300000', updated: START - 1_000 });
    await first.store.flush();

    // A deploy: the next server starts on the same database just before the first rooms idle out;
    // the room changed a second before them is past the limit.
    const later = START + ROOM_LIMITS.idleMs - 500;
    const second = await boot(db, later);
    expect(second.store.rooms().map((room) => room.code)).toEqual([code, '200000']);
    expect(await row(db, '300000')).toBeUndefined();
    const room = second.store.get(code) as ModeRoom;
    expect(room.stage).toBe('question');
    // The match deadline has passed, so its timer is due at once; the token wait is still ahead.
    expect(second.server.timers.dueAt(code)).toBe(START + BOT_MS);
    expect(second.server.timers.dueAt('200000')).toBe(START + ROOM_LIMITS.idleMs);

    // The seat token resumes on its device without entering the ID again (PLAY-13).
    const a = second.connect({ room: code, token: host.token });
    expect(a.last()).toMatchObject({ code, stage: 'question' });
    second.clock.advance(0);
    expect(room.stage).toBe('finished');
    expect(a.last()?.stage).toBe('finished');
    await second.store.flush();
    expect((await row(db, code))?.state.stage).toBe('finished');
  });

  it('plays a room stored with an older difficulty name at its step (GAMES-21)', async () => {
    const db = await database();
    const first = await boot(db, START);
    const host = first.server.lobby.create(
      { title: '이전 방', name: '호스트', games: ['cube-count'] },
      DEVICE,
    );
    // A row written before the steps names `hard` in its settings.
    (host.room.settings as { difficulty: string }).difficulty = 'hard';
    first.store.set(host.room);
    await first.store.flush();

    const second = await boot(db, START + 1_000);
    const a = second.connect({ room: host.room.code, token: host.token });
    a.send({ type: 'room.start' });
    const room = second.store.get(host.room.code) as ModeRoom;
    expect(room.match?.difficulty).toBe('5');
    expect(a.last()?.gameDifficulty).toBe('5');
  });
});
