import { fileURLToPath } from 'node:url';
import type { RoomView, ServerMessage } from '@archive/contracts';
import {
  type AnyEngine,
  type GameEngine,
  loadEngine,
  setWordData,
  wordDataFrom,
} from '@archive/engine';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { pgStore } from '../db/store.ts';
import { dealtWords, WORD_GAME, WORD_WINDOW } from '../match/model.ts';
import { manualTimerClock } from '../match/testing.ts';
import { memoryStore } from '../rooms/index.ts';
import { sequenceIds } from '../rooms/testing.ts';
import { type ModeRoom, composeServer } from './index.ts';

// A room remembers the words of its last five Hidden Word deals, privately, and the sixth start after them
// shares none (GAMES-22). The real engine deals from a 300-answer fixture; a stub stands in for another game.

const ANSWERS = 300;
const words = Array.from({ length: ANSWERS }, (_, index) => String.fromCodePoint(0xac00 + index));
const START = 1_800_000_000_000;
const device = (n: number) => `device-${String(n).padStart(10, '0')}`;

const stub: GameEngine<{ result: null }, { type: string }, object, unknown> = {
  id: 'gradation',
  version: 1,
  create: () => ({ state: { result: null }, deadline: null }),
  act: (state) => ({ state, deadline: null }),
  advance: (state) => ({ state, deadline: null }),
  leave: (state) => ({ state, deadline: null }),
  view: () => ({ phase: 'play' }),
};

let real: AnyEngine;
beforeAll(async () => {
  setWordData(
    wordDataFrom(
      {
        words,
        answers: Object.fromEntries(words.map((word) => [word, { nearest: [0, 1, 2] }])),
      },
      new Uint8Array(ANSWERS * ANSWERS),
    ),
  );
  real = await loadEngine(WORD_GAME);
});

/** The real engine, recording the exclusion each start handed it. */
function recording() {
  const excluded: (readonly string[] | undefined)[] = [];
  const engine = {
    ...real,
    create: (options: { exclude?: readonly string[] }, ...rest: unknown[]) => {
      excluded.push(options.exclude);
      return (real.create as (...args: unknown[]) => unknown)(options, ...rest);
    },
  } as unknown as AnyEngine;
  return { excluded, engine };
}

function build(
  options: { store?: ReturnType<typeof memoryStore>; on?: boolean; edition?: string } = {},
) {
  const clock = manualTimerClock(START);
  const { excluded, engine } = recording();
  let seeds = 3;
  let matchIds = 0;
  const server = composeServer({
    clock,
    store: options.store ?? memoryStore(),
    ids: sequenceIds(),
    version: 'test',
    engines: new Map<string, AnyEngine>([
      [WORD_GAME, engine],
      ['gradation', stub],
    ]),
    random: () => seeds++,
    matchId: () => `match-${String(++matchIds)}`,
    excludeWordDeals: options.on ?? true,
    ...(options.edition !== undefined && { wordEdition: options.edition }),
  });

  function connect(deviceId: string, resume?: { room: string; token: string }) {
    const inbox: ServerMessage[] = [];
    const connection = server.hub.connect({ send: (message) => inbox.push(message) });
    const send = (message: object) => {
      connection.receive(JSON.stringify(message));
    };
    send({
      type: 'hello',
      deviceId,
      version: 'test',
      tab: 'tab-0000000000001',
      ...(resume && { resume }),
    });
    const views = (): RoomView[] =>
      inbox.flatMap((message) => (message.type === 'view' ? [message.view] : []));
    const error = () => inbox.filter((message) => message.type === 'error').at(-1);
    return { send, views, error };
  }

  function open(body: object = {}) {
    const host = server.lobby.create({ title: '단어 방', name: '호스트', ...body }, device(1));
    const room = host.room as ModeRoom;
    const a = connect(device(1), { room: room.code, token: host.token });
    return { room, a, host };
  }
  function casual() {
    const made = open();
    const b = connect(device(2));
    b.send({ type: 'room.join', room: made.room.code, name: '손님' });
    return { ...made, b };
  }
  return { clock, server, excluded, connect, open, casual };
}

const dealOf = (room: ModeRoom) => dealtWords(WORD_GAME, room.match?.state) ?? [];

/** Ends the running game as its result screen would, so the next start can be asked for. */
const finish = (room: ModeRoom) => {
  room.stage = 'finished';
};

describe('Hidden Word deal history per room (GAMES-22)', () => {
  it('deals six consecutive casual starts with no shared word, then frees the first deal on the seventh', () => {
    const { casual, excluded } = build();
    const { room, a } = casual();
    const deals: string[][] = [];
    for (let start = 0; start < WORD_WINDOW + 1; start += 1) {
      a.send({ type: 'room.start', game: WORD_GAME });
      expect(room.stage).toBe('question');
      deals.push(dealOf(room));
      finish(room);
      a.send({ type: 'room.rematch' });
      expect(room.stage).toBe('lobby');
    }
    expect(deals.flat()).toHaveLength(180);
    expect(new Set(deals.flat()).size).toBe(180);
    expect(room.wordDeals).toEqual(deals.slice(1));

    a.send({ type: 'room.start', game: WORD_GAME });
    const barred = new Set(excluded[6]);
    expect(excluded[6]).toHaveLength(150);
    expect(deals.slice(1).every((deal) => deal.every((word) => barred.has(word)))).toBe(true);
    expect(deals[0]?.some((word) => barred.has(word))).toBe(false);
    expect(dealOf(room).some((word) => barred.has(word))).toBe(false);
    expect(room.wordDeals).toEqual([...deals.slice(2), dealOf(room)]);
  });

  it('refuses the start that would need a word of the last five deals, and relaxes nothing', () => {
    // 179 answers, each with more than ten hints at 96%: five deals leave 29, one short of a sixth.
    const bank = words.slice(0, 179);
    const nearest = Array.from({ length: 12 }, (_, index) => index);
    setWordData(
      wordDataFrom(
        { words: bank, answers: Object.fromEntries(bank.map((word) => [word, { nearest }])) },
        new Uint8Array(bank.length ** 2).fill(192),
      ),
      'short-bank',
    );
    const { casual } = build({ edition: 'short-bank' });
    const { room, a } = casual();
    for (let start = 0; start < WORD_WINDOW; start += 1) {
      a.send({ type: 'room.start', game: WORD_GAME });
      expect(room.stage).toBe('question');
      finish(room);
      a.send({ type: 'room.rematch' });
    }
    const window = structuredClone(room.wordDeals);
    expect(new Set(window?.flat()).size).toBe(150);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    a.send({ type: 'room.start', game: WORD_GAME });
    expect(a.error()).toMatchObject({ request: 'room.start' });
    expect(room.stage).toBe('lobby');
    expect(room.wordDeals).toEqual(window);
    errors.mockRestore();
  });

  it('keeps the window across practice starts and 한 판 더', () => {
    const { open, excluded } = build();
    const { room, a } = open({ mode: 'practice' });
    const deals: string[][] = [];
    a.send({ type: 'room.start', game: WORD_GAME });
    for (let start = 0; start < WORD_WINDOW; start += 1) {
      expect(room.stage).toBe('question');
      deals.push(dealOf(room));
      finish(room);
      a.send({ type: 'room.replay', difficulty: 'normal' });
    }
    deals.push(dealOf(room));
    expect(new Set(deals.flat()).size).toBe(180);
    expect(excluded.map((list) => list?.length ?? 0)).toEqual([0, 30, 60, 90, 120, 150]);
  });

  it('does not age with another game, a new room, a refused or repeated start, a reconnect or a second round', () => {
    const { casual, open, connect, clock, excluded } = build();
    const { room, a, host } = casual();
    a.send({ type: 'room.start', game: WORD_GAME });
    const first = dealOf(room);
    expect(room.wordDeals).toEqual([first]);

    // A repeated start while the game runs is refused and records nothing.
    a.send({ type: 'room.start', game: WORD_GAME });
    expect(a.error()).toBeDefined();
    expect(room.wordDeals).toEqual([first]);

    // A reconnect shows the running game and records nothing.
    const again = connect(device(1), { room: room.code, token: host.token });
    expect(again.views().at(-1)?.stage).toBe('question');
    expect(room.wordDeals).toEqual([first]);

    // Round two reuses the envelopes: nothing is dealt, nothing is recorded.
    const state = () => room.match?.state as { round: number };
    for (let step = 0; step < 400 && state().round < 2 && room.stage === 'question'; step += 1) {
      clock.advance(30_000);
    }
    expect(state().round).toBeGreaterThanOrEqual(2);
    expect(dealOf(room)).toEqual(first);
    expect(room.wordDeals).toEqual([first]);

    // Another game in the room leaves the window where it was.
    finish(room);
    again.send({ type: 'room.rematch' });
    again.send({ type: 'room.start', game: 'gradation' });
    expect([room.stage, again.error()]).toEqual(['question', undefined]);
    expect(room.match?.gameId).toBe('gradation');
    expect(room.wordDeals).toEqual([first]);
    finish(room);
    again.send({ type: 'room.rematch' });

    // A refused start (too few seated) records nothing.
    const alone = open();
    alone.a.send({ type: 'room.start', game: WORD_GAME });
    expect(alone.a.error()).toBeDefined();
    expect(alone.room.stage).toBe('lobby');
    expect(alone.room.wordDeals ?? []).toEqual([]);

    // The same players in a new room start with no history.
    const before = excluded.length;
    const fresh = open();
    const b2 = connect(device(2));
    b2.send({ type: 'room.join', room: fresh.room.code, name: '손님' });
    fresh.a.send({ type: 'room.start', game: WORD_GAME });
    expect(excluded.slice(before)).toEqual([[]]);
    expect(fresh.room.wordDeals).toHaveLength(1);
    expect(room.wordDeals).toEqual([first]);
  });

  it('takes the history through a tournament stage that deals Hidden Word', () => {
    const { open, connect, excluded } = build();
    const { room, a } = open({ mode: 'tournament' });
    connect(device(2)).send({ type: 'room.join', room: room.code, name: '손님' });
    a.send({ type: 'room.start' });
    const game = room.tournament;
    if (!game?.stage) throw new Error('no stage');
    // The tournament's day order reaches Hidden Word on its fifth day; the stage is set there directly.
    (game.stage as { gameId: string }).gameId = WORD_GAME;
    a.send({ type: 'room.tournament', step: { kind: 'begin' } });
    expect(room.match?.gameId).toBe(WORD_GAME);
    expect(room.wordDeals).toEqual([dealOf(room)]);
    expect(excluded).toEqual([[]]);
  });

  it('keeps recording but does not exclude while the new dealing policy is off', () => {
    const { casual, excluded } = build({ on: false });
    const { room, a } = casual();
    a.send({ type: 'room.start', game: WORD_GAME });
    const first = dealOf(room);
    finish(room);
    a.send({ type: 'room.rematch' });
    a.send({ type: 'room.start', game: WORD_GAME });
    expect(excluded).toEqual([undefined, undefined]);
    expect(room.wordDeals).toEqual([first, dealOf(room)]);
  });

  it('never shows the history to a player or a spectator', () => {
    const { casual, connect } = build();
    const { room, a, b } = casual();
    const spectator = connect(device(9));
    for (let start = 0; start < 2; start += 1) {
      a.send({ type: 'room.start', game: WORD_GAME });
      if (start === 0) finish(room);
      if (start === 0) a.send({ type: 'room.rematch' });
    }
    const old = (room.wordDeals ?? [])[0] ?? [];
    expect(old).toHaveLength(30);
    for (const peer of [a, b, spectator]) {
      const shown = JSON.stringify(peer.views());
      expect(shown).not.toContain('wordDeals');
      for (const word of old) expect(shown).not.toContain(`"${word}"`);
    }
  });
});

describe('Hidden Word history across restores (ARCH-9)', () => {
  const restart = (saved: ModeRoom[]) => {
    const store = memoryStore();
    for (const room of saved) store.set(structuredClone(room));
    return build({ store });
  };

  it('continues the window through a restored room', () => {
    const first = build();
    const { room, a } = first.casual();
    for (let start = 0; start < 2; start += 1) {
      a.send({ type: 'room.start', game: WORD_GAME });
      finish(room);
      a.send({ type: 'room.rematch' });
    }
    const seen = (room.wordDeals ?? []).flat();
    expect(seen).toHaveLength(60);

    const second = restart([JSON.parse(JSON.stringify(room)) as ModeRoom]);
    const restored = second.server.store.get(room.code) as ModeRoom;
    expect(restored.wordDeals).toEqual(room.wordDeals);
    const host = restored.players[0];
    const peer = second.connect(device(1), { room: room.code, token: host?.token ?? '' });
    peer.send({ type: 'room.start', game: WORD_GAME });
    expect(second.excluded).toEqual([seen]);
    expect(restored.wordDeals).toHaveLength(3);
  });

  it('seeds a room saved without history once from the game it holds, and from nothing when it holds none', () => {
    const first = build();
    const { room, a } = first.casual();
    a.send({ type: 'room.start', game: WORD_GAME });
    const dealt = dealOf(room);
    const legacy = JSON.parse(JSON.stringify(room)) as ModeRoom;
    delete legacy.wordDeals;

    const second = restart([legacy]);
    const restored = second.server.store.get(room.code) as ModeRoom;
    expect(restored.wordDeals).toEqual([dealt]);
    finish(restored);
    const host = restored.players[0];
    const peer = second.connect(device(1), { room: room.code, token: host?.token ?? '' });
    peer.send({ type: 'room.rematch' });
    peer.send({ type: 'room.start', game: WORD_GAME });
    // Seeded once: the next deal excludes the held deal and records after it, not twice.
    expect(second.excluded).toEqual([dealt]);
    expect(restored.wordDeals).toEqual([dealt, dealOf(restored)]);

    // A legacy room in the lobby, or holding another game, has nothing to recover.
    const idle = JSON.parse(JSON.stringify(room)) as ModeRoom;
    delete idle.wordDeals;
    delete idle.match;
    idle.stage = 'lobby';
    const third = restart([idle]);
    expect((third.server.store.get(room.code) as ModeRoom).wordDeals).toEqual([]);
    const other = JSON.parse(JSON.stringify(restored)) as ModeRoom;
    delete other.wordDeals;
    if (other.match) other.match.gameId = 'gradation';
    const fourth = restart([other]);
    expect((fourth.server.store.get(room.code) as ModeRoom).wordDeals).toEqual([]);
  });

  it('keeps a legacy room’s held deal when its game is left before any restart', () => {
    const first = build();
    const { room, a } = first.casual();
    a.send({ type: 'room.start', game: WORD_GAME });
    const dealt = dealOf(room);
    delete room.wordDeals;
    finish(room);
    a.send({ type: 'room.rematch' });
    expect(room.match).toBeUndefined();
    expect(room.wordDeals).toEqual([dealt]);
  });

  // PGlite boots and migrates per test: about 3 s alone, over 5 s under the parallel suite.
  it(
    'writes the room and its history in one row and reads both back from PostgreSQL',
    { timeout: 30_000 },
    async () => {
      const db = drizzle(new PGlite());
      await migrate(db, {
        migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
      });
      const clock = manualTimerClock(START);
      const store = await pgStore(db, { clock });
      const made = build({ store });
      const { room, a } = made.casual();
      for (let start = 0; start < 2; start += 1) {
        a.send({ type: 'room.start', game: WORD_GAME });
        if (start === 0) {
          finish(room);
          a.send({ type: 'room.rematch' });
        }
      }
      await store.flush();
      const reread = await pgStore(db, { clock });
      const saved = reread.rooms().find((entry) => entry.code === room.code) as
        ModeRoom | undefined;
      expect(saved?.wordDeals).toEqual(room.wordDeals);
      expect(saved?.wordDeals).toHaveLength(2);
      // The saved history ends with the deal of the saved match: one write holds both.
      expect(saved?.wordDeals?.at(-1)).toEqual(dealtWords(WORD_GAME, saved?.match?.state));
    },
  );
});
