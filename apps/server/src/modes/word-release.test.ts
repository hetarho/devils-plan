import { fileURLToPath } from 'node:url';
import type { RoomView, ServerMessage } from '@archive/contracts';
import {
  type AnyEngine,
  CURRENT_WORD_EDITION,
  LEGACY_WORD_EDITION,
  type WordData,
  loadEngine,
  setWordData,
} from '@archive/engine';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WORD_GAME, WORD_WINDOW, dealtWords } from '../match/model.ts';
import { manualTimerClock } from '../match/testing.ts';
import { type WordEditions, openWordEditions } from '../match/word-data.ts';
import { memoryStore } from '../rooms/index.ts';
import { sequenceIds } from '../rooms/testing.ts';
import { type ModeRoom, composeServer } from './index.ts';

// T272, T444: the edition that new Hidden Word games are dealt from, read through the shipped reader (the committed
// `editions/expanded-2112-v2-tenths` shards, not a fixture), played by two seats through the room's own messages: prep, the
// 95% transition or the automatic clue, the guess and the scoring, from a new game and from one restored mid-way.

/** The fields of the match state the test reads; the engine's state type is not part of its public exports. */
interface WordState {
  phase: string;
  stage: number;
  speaker: string | null;
  secret: string | null;
  edition?: string;
  envelopes: string[][];
  seats: {
    id: string;
    envelope?: number;
    word: string | null;
    firstWord?: string;
    practiced?: boolean;
    points: number;
  }[];
  hints: { word: string; score: number; stage: number; automatic: boolean }[];
  guesses: Record<string, unknown>;
}

const DATA_DIR = fileURLToPath(new URL('../../word-data/', import.meta.url));
/** Words GAMES-30 names as examples of the added headwords. */
const ADDED = ['너', '그녀', '누구', '무엇', '이것', '버스터미널', '버스정류장', '택시기사'];
/** The edition games were dealt from before the current one; it left the tree with T444. */
const REMOVED = 'expanded-2012-v2-tenths';
const START = 1_800_000_000_000;
const device = (n: number) => `device-${String(n).padStart(10, '0')}`;

let editions: WordEditions;
let engine: AnyEngine;
let current: WordData;
beforeAll(async () => {
  // Checksums are verified by the reader's own tests and by `score_shards.py verify`; opening skips the hash pass.
  editions = openWordEditions(DATA_DIR, { checksums: false });
  for (const [id, data] of editions.editions) setWordData(data, id);
  const found = editions.editions.get(CURRENT_WORD_EDITION);
  if (!found) throw new Error('the current edition is not shipped');
  current = found;
  engine = await loadEngine(WORD_GAME);
});
afterAll(() => {
  editions.close();
});

function build(store = memoryStore(), seed = 3, edition: string | null = CURRENT_WORD_EDITION) {
  const clock = manualTimerClock(START);
  let seeds = seed;
  let matchIds = 0;
  const server = composeServer({
    clock,
    store,
    ids: sequenceIds(),
    version: 'test',
    engines: new Map<string, AnyEngine>([[WORD_GAME, engine]]),
    random: () => seeds++,
    matchId: () => `match-${String(++matchIds)}`,
    excludeWordDeals: true,
    ...(edition !== null && { wordEdition: edition }),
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
    const rejected = () => inbox.filter((message) => message.type === 'rejected');
    const closed = () => inbox.filter((message) => message.type === 'closed');
    return { send, views, rejected, closed };
  }
  /** A room of two human seats; `first` and `second` are their connections. */
  function room(firstDevice = 1, secondDevice = 2) {
    const host = server.lobby.create({ title: '단어 방', name: '호스트' }, device(firstDevice));
    const made = host.room as ModeRoom;
    const first = connect(device(firstDevice), { room: made.code, token: host.token });
    const second = connect(device(secondDevice));
    second.send({ type: 'room.join', room: made.code, name: '손님' });
    return { room: made, first, second };
  }
  return { clock, server, connect, room };
}

type Peer = ReturnType<ReturnType<typeof build>['connect']>;

function sendMove(room: ModeRoom, peer: Peer, action: Record<string, unknown>): void {
  const turn = peer.views().at(-1)?.match?.turn;
  if (turn === undefined) throw new Error('no turn key to answer on');
  const before = peer.rejected().length;
  peer.send({ type: 'game.act', matchId: room.match?.id, gameIndex: room.gameIndex, turn, action });
  expect(peer.rejected()).toHaveLength(before);
}

// Row and column by word, kept per table: a search of 165,038 words for every score took half a minute a test.
const indexes = new WeakMap<
  WordData,
  { rows: Map<string, number>; columns: Map<string, number> }
>();
function indexOf(data: WordData) {
  let found = indexes.get(data);
  if (!found) {
    const places = (words: readonly string[]) => new Map(words.map((word, at) => [word, at]));
    found = { rows: places(data.words), columns: places(Object.keys(data.answers)) };
    indexes.set(data, found);
  }
  return found;
}
const percentIn = (data: WordData, hint: string, secret: string) => {
  const { rows, columns } = indexOf(data);
  return data.byte(rows.get(hint) ?? -1, columns.get(secret) ?? -1) / (data.steps ?? 2);
};
/** The words in the answer's nearest list that score at least 95% without being the answer itself. */
const highIn = (data: WordData, secret: string) =>
  (data.answers[secret]?.nearest ?? [])
    .map((index) => data.words[index] ?? '')
    .filter((word) => word !== secret && percentIn(data, word, secret) >= 95);

interface Trace {
  actions: string[];
  /** The phase right after each presenter hint, with the score of the last hint shown and whether it was the automatic clue. */
  hints: {
    phase: string;
    score: number;
    automatic: boolean;
    given: number;
    secret: string;
    table: number;
  }[];
}

/**
 * Plays the open match to its end through `game.act`. `automatic` marks the seats that give only hints under 95%,
 * from the far end of their word's nearest list, so their stages run to the automatic clue: since the owner's rule of
 * 261216 every dealt word has ten hints above 95.0 (GAMES-22). The other seats give the closest hints. Stops at `stopAt` calls to let a
 * test restore the room midway.
 */
function play(
  made: { room: ModeRoom; clock: ReturnType<typeof build>['clock'] },
  peers: Peer[],
  automatic: readonly boolean[],
  stopAfter = Infinity,
  data: WordData = current,
): Trace {
  const trace: Trace = { actions: [], hints: [] };
  const { room, clock } = made;
  let calls = 0;
  for (let guard = 0; guard < 600 && room.stage === 'question' && calls < stopAfter; guard += 1) {
    const state = room.match?.state as WordState;
    const send = (seat: number, action: Record<string, unknown>) => {
      const peer = peers[seat];
      if (!peer) throw new Error('no peer for the seat');
      sendMove(room, peer, action);
      trace.actions.push(`${String(seat)}:${JSON.stringify(action)}`);
      calls += 1;
    };
    const seatIndex = (id: string | null) => state.seats.findIndex((seat) => seat.id === id);

    if (state.phase === 'practice') {
      send(
        state.seats.findIndex((seat) => !seat.practiced),
        { type: 'practice-done' },
      );
    } else if (state.phase === 'envelopes') {
      const free = state.envelopes.findIndex(
        (_, index) => !state.seats.some((seat) => seat.envelope === index),
      );
      const seat = state.seats.findIndex((entry) => entry.envelope === undefined);
      send(seat, { type: 'envelope', index: free });
    } else if (state.phase === 'choose' && state.seats.some((seat) => !seat.word)) {
      const seat = state.seats.findIndex((entry) => !entry.word);
      const mine = state.seats[seat];
      const options = (state.envelopes[mine?.envelope ?? 0] ?? []).filter(
        (word) => word !== mine?.firstWord,
      );
      const fits = options.filter((word) => highIn(data, word).length > 0 !== automatic[seat]);
      send(seat, { type: 'choose', value: fits[0] ?? options[0] });
    } else if (state.phase === 'hints') {
      const secret = state.secret ?? '';
      const used = new Set(state.hints.map((hint) => hint.word));
      const speaker = seatIndex(state.speaker);
      const nearest = (data.answers[secret]?.nearest ?? []).map((index) => data.words[index] ?? '');
      const pool = automatic[speaker]
        ? nearest.reverse().filter((word) => percentIn(data, word, secret) < 95)
        : nearest;
      const hint = pool.find((word) => word !== secret && !used.has(word));
      send(speaker, { type: 'hint', value: hint });
      const after = room.match?.state as WordState;
      trace.hints.push({
        phase: after.phase,
        score: after.hints.at(-1)?.score ?? -1,
        automatic: after.hints.at(-1)?.automatic ?? false,
        // The score of the hint the presenter typed, which the automatic clue may follow.
        given: after.hints.findLast((entry) => !entry.automatic)?.score ?? -1,
        secret,
        // What the table the match was dealt with says for this hint.
        table: percentIn(data, hint ?? '', secret),
      });
    } else if (state.phase === 'guesses') {
      const guesser = state.seats.findIndex(
        (seat) => seat.id !== state.speaker && !Object.hasOwn(state.guesses, seat.id),
      );
      if (guesser < 0) {
        clock.advance(8_000);
        continue;
      }
      send(guesser, { type: 'guess', value: state.secret });
    } else clock.advance(8_000);
  }
  return trace;
}

const dealOf = (room: ModeRoom) => dealtWords(WORD_GAME, room.match?.state) ?? [];
const finish = (room: ModeRoom) => {
  room.stage = 'finished';
};

describe(
  'the shipped expanded edition is the default for new Hidden Word games (GAMES-16, GAMES-22)',
  { timeout: 60_000 },
  () => {
    it('ships a pool of 2,112 answers with the original 500 first', () => {
      const answers = Object.keys(current.answers);
      expect(new Set(answers).size).toBe(answers.length);
      expect(answers).toHaveLength(2112);
      expect([...editions.editions.keys()]).toEqual([LEGACY_WORD_EDITION, CURRENT_WORD_EDITION]);
      const original = editions.editions.get(LEGACY_WORD_EDITION);
      expect(Object.keys(original?.answers ?? {})).toEqual(answers.slice(0, 500));
    });

    it('deals six games through one room with no shared word, and a second room independently', () => {
      const made = build();
      const one = made.room(1, 2);
      const two = made.room(3, 4);
      const pool = new Set(Object.keys(current.answers));
      const dealt: Record<'one' | 'two', string[][]> = { one: [], two: [] };
      for (let start = 0; start < WORD_WINDOW + 2; start += 1) {
        for (const [key, entry] of [
          ['one', one],
          ['two', two],
        ] as const) {
          entry.first.send({ type: 'room.start', game: WORD_GAME });
          expect(entry.room.stage).toBe('question');
          expect((entry.room.match?.state as WordState).edition).toBe(CURRENT_WORD_EDITION);
          dealt[key].push(dealOf(entry.room));
          finish(entry.room);
          entry.first.send({ type: 'room.rematch' });
        }
      }
      for (const key of ['one', 'two'] as const) {
        const deals = dealt[key];
        expect(deals).toHaveLength(WORD_WINDOW + 2);
        const sixDeals = deals.slice(0, WORD_WINDOW + 1).flat();
        expect(sixDeals).toHaveLength(180);
        expect(new Set(sixDeals).size).toBe(180);
        for (const word of deals.flat()) expect(pool.has(word)).toBe(true);
        // The seventh deal may reuse the first deal's words but never those of deals two to six.
        const barred = new Set(deals.slice(1, WORD_WINDOW + 1).flat());
        for (const word of deals[WORD_WINDOW + 1] ?? []) expect(barred.has(word)).toBe(false);
      }
      // The second room's window never saw the first room's deals: its first deal was drawn from the whole pool.
      expect(one.room.wordDeals).toHaveLength(WORD_WINDOW);
      expect(two.room.wordDeals).toHaveLength(WORD_WINDOW);
      expect(new Set([...dealt.one.flat(), ...dealt.two.flat()]).size).toBeLessThan(
        dealt.one.flat().length + dealt.two.flat().length,
      );
    });

    it('plays a two-seat game through practice, the 95% transition, the guess and the scoring', () => {
      const made = build();
      const { room, first, second } = made.room();
      first.send({ type: 'room.start', game: WORD_GAME });
      expect(room.stage).toBe('question');
      const start = room.match?.state as WordState;
      expect(start.edition).toBe(CURRENT_WORD_EDITION);
      expect(room.match?.version).toBe(9);
      expect(first.views().at(-1)?.match).toMatchObject({
        phase: 'practice',
        dueAt: START + 300000,
      });
      const pair = { answer: '냄비', hint: '주전자' };
      sendMove(room, first, { type: 'practice', ...pair });
      const history = (peer: Peer) =>
        peer
          .views()
          .at(-1)
          ?.match?.boards?.find(({ style }) => style === 'word-practice');
      expect(history(first)?.cells[0]).toMatchObject({
        text: '냄비 → 주전자',
        detail: `${percentIn(current, pair.hint, pair.answer).toFixed(1)}%`,
      });
      expect(history(second)).toBeUndefined();

      const trace = play({ room, clock: made.clock }, [first, second], [false, false]);
      expect(room.stage).not.toBe('question');
      const end = room.match?.state as WordState;
      expect(end.phase).toBe('finished');
      // Every presentation reached the guess stage on a hint of at least 95%, never on a gate or an override.
      expect(trace.hints.length).toBeGreaterThan(0);
      for (const hint of trace.hints) {
        expect(hint.score).toBeGreaterThanOrEqual(95);
        expect(hint.score).toBe(hint.table);
        expect(hint.phase).toBe('guesses');
      }
      const points = end.seats.map((seat) => seat.points);
      expect(points.every((value) => value > 0)).toBe(true);
      expect(room.match?.result).toBeDefined();
      // The spectator and the other seat never see the hidden word before the reveal.
      const open = JSON.stringify(first.views().find((view) => view.match?.phase === 'choose'));
      expect(open).not.toContain('"secret"');
    });

    it('reads 버스기사 for 버스 as one score in the practice, as a hint, typed with its space and by a computer', () => {
      const score = percentIn(current, '버스기사', '버스');
      expect(score).toBe(87.8);
      /** A match whose person presents 버스, put into every envelope by hand, after both practice lookups. */
      const presenting = () => {
        const made = build();
        const { room, first, second } = made.room();
        first.send({ type: 'room.seat', slot: 3, occupied: true });
        first.send({ type: 'room.botLevel', slot: 3, difficulty: 'expert' });
        first.send({ type: 'room.start', game: WORD_GAME });
        for (const hint of ['버스기사', '버스 기사']) {
          sendMove(room, first, { type: 'practice', answer: '버스', hint });
          const shown = first.views().at(-1)?.match?.boards;
          expect(shown?.find(({ style }) => style === 'word-practice')?.cells).toMatchObject([
            { text: '버스 → 버스기사', detail: `${score.toFixed(1)}%` },
          ]);
        }
        for (const peer of [first, second]) sendMove(room, peer, { type: 'practice-done' });
        const at = () => room.match?.state as WordState;
        const computer = at().seats[2]?.id ?? '';
        for (const [index, peer] of [first, second].entries()) {
          const free = at().envelopes.findIndex(
            (_, envelope) => !at().seats.some((seat) => seat.envelope === envelope),
          );
          if (at().seats[index]?.envelope === undefined)
            sendMove(room, peer, { type: 'envelope', index: free });
        }
        for (let guard = 0; at().phase === 'envelopes' && guard < 50; guard += 1)
          made.clock.advance(1000);
        const order = (at() as unknown as { order: string[] }).order;
        order.sort((a, b) => Number(a === computer) - Number(b === computer));
        const peers = [first, second];
        const presenter = at().seats.findIndex((seat) => seat.id === order[0]);
        const mine = at().seats[presenter]?.envelope ?? -1;
        at().envelopes[mine] = (at().envelopes[mine] ?? []).map(() => '버스');
        for (const [index, peer] of peers.entries())
          sendMove(room, peer, {
            type: 'choose',
            value: at().envelopes[at().seats[index]?.envelope ?? -1]?.[0],
          });
        for (let guard = 0; at().phase === 'choose' && guard < 50; guard += 1)
          made.clock.advance(1000);
        expect(at()).toMatchObject({ phase: 'hints', speaker: order[0], secret: '버스' });
        const peer = peers[presenter];
        if (!peer) throw new Error('no person presents');
        return { ...made, room, peer, at, computer };
      };

      for (const value of ['버스기사', '버스 기사']) {
        const { clock, room, peer, at, computer } = presenting();
        sendMove(room, peer, { type: 'hint', value });
        expect(at().hints).toMatchObject([{ word: '버스기사', score }]);
        expect(JSON.stringify(peer.views().at(-1)?.match?.boards)).toContain(
          `${score.toFixed(1)}%`,
        );
        // A close hint opens the guesses; taken off the table again, it leaves the computer 버스기사 alone to read.
        // No other answer has that score for it, so the best fit is 버스 only when both read the same cell.
        sendMove(room, peer, { type: 'hint', value: '자동차' });
        expect(at().phase).toBe('guesses');
        at().hints.length = 1;
        for (let guard = 0; !at().guesses[computer] && guard < 60; guard += 1) clock.advance(1000);
        expect(at().guesses[computer]).toEqual(['버스']);
      }
    });

    it('takes the added words that are no plain noun, or hold an answer, as hints', () => {
      const made = build();
      const { room, first, second } = made.room();
      first.send({ type: 'room.start', game: WORD_GAME });
      // Both seats play on to the first hint, so one of them presents.
      play({ room, clock: made.clock }, [first, second], [true, true], 6);
      const state = () => room.match?.state as WordState;
      expect(state()).toMatchObject({ phase: 'hints', hints: [], stage: 1 });
      const speaker = state().seats.findIndex((seat) => seat.id === state().speaker);
      const peer = [first, second][speaker];
      if (!peer) throw new Error('no person presents');
      const given = ADDED.map((word) => ({
        word,
        score: percentIn(current, word, state().secret ?? ''),
      }));
      for (const { word, score } of given) {
        expect(score).toBeLessThan(95);
        sendMove(room, peer, { type: 'hint', value: word });
      }
      expect(state().hints).toMatchObject(given);
    });

    it('runs the hints to the automatic clue when no word scores 95%, and scores the guess', () => {
      const made = build(memoryStore(), 11);
      const { room, first, second } = made.room();
      first.send({ type: 'room.start', game: WORD_GAME });
      const trace = play({ room, clock: made.clock }, [first, second], [true, true]);
      const end = room.match?.state as WordState;
      expect(end.phase).toBe('finished');
      expect(trace.hints.some((hint) => hint.phase === 'guesses')).toBe(true);
      // Every typed hint stays under 95%, so each stage ends on the tenth hint with the closest word shown
      // automatically; that word has 95% or more, as every dealt answer has ten above it (GAMES-22, 261216).
      for (const hint of trace.hints) expect(hint.given).toBeLessThan(95);
      for (const hint of trace.hints.filter((entry) => entry.phase === 'guesses')) {
        expect(hint.automatic).toBe(true);
        expect(hint.score).toBeGreaterThanOrEqual(95);
      }
      expect(end.seats.every((seat) => seat.points > 0)).toBe(true);
    });

    it('restores the practice deadline and first completion, then plays to the same scores', () => {
      const run = (restoreAfter: number | undefined) => {
        const first = build();
        const { room, first: a, second: b } = first.room();
        a.send({ type: 'room.start', game: WORD_GAME });
        if (restoreAfter === undefined) {
          const trace = play({ room, clock: first.clock }, [a, b], [false, true]);
          return { room, trace };
        }
        const head = play({ room, clock: first.clock }, [a, b], [false, true], restoreAfter);
        const saved = JSON.parse(JSON.stringify(room)) as ModeRoom;
        const store = memoryStore();
        store.set(saved);
        const second = build(store);
        const restored = second.server.store.get(room.code) as ModeRoom;
        const [host, guest] = restored.players;
        const pa = second.connect(device(1), { room: room.code, token: host?.token ?? '' });
        const pb = second.connect(device(2), { room: room.code, token: guest?.token ?? '' });
        expect((restored.match?.state as WordState).edition).toBe(CURRENT_WORD_EDITION);
        expect(pa.views().at(-1)?.match).toMatchObject({
          phase: 'practice',
          dueAt: START + 300000,
        });
        expect(pa.views().at(-1)?.match?.entry).toBeUndefined();
        expect(pb.views().at(-1)?.match?.entry?.fields).toHaveLength(2);
        const tail = play({ room: restored, clock: second.clock }, [pa, pb], [false, true]);
        return { room: restored, trace: { actions: [...head.actions, ...tail.actions] } };
      };
      const whole = run(undefined);
      const restored = run(1);
      expect(restored.trace.actions).toEqual(whole.trace.actions);
      expect(restored.room.match?.state).toEqual(whole.room.match?.state);
    });

    it('keeps the edition and the shown scores when both seats reconnect to a restored game mid-way', () => {
      const first = build();
      const { room, first: a, second: b } = first.room();
      a.send({ type: 'room.start', game: WORD_GAME });
      // Both seats give only low hints, so after these moves several are on the table and none has closed the stage.
      play({ room, clock: first.clock }, [a, b], [true, true], 11);
      const live = room.match?.state as WordState;
      expect(live.phase).toBe('hints');
      expect(live.hints.length).toBeGreaterThan(2);
      const shown = a.views().at(-1)?.match?.boards;

      const store = memoryStore();
      store.set(JSON.parse(JSON.stringify(room)) as ModeRoom);
      const second = build(store);
      const restored = second.server.store.get(room.code) as ModeRoom;
      const [host, guest] = restored.players;
      const pa = second.connect(device(1), { room: room.code, token: host?.token ?? '' });
      second.connect(device(2), { room: room.code, token: guest?.token ?? '' });
      const state = restored.match?.state as WordState;
      expect(state.edition).toBe(CURRENT_WORD_EDITION);
      expect(state.hints).toEqual(live.hints);
      for (const { word, score } of state.hints)
        expect(score).toBe(percentIn(current, word, state.secret ?? ''));
      expect(pa.views().at(-1)?.match?.boards).toEqual(shown);
    });

    it('closes a stored game of the removed edition as a failed room, never rescored, and keeps the others (ARCH-8)', () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const before = build();
      const gone = before.room(1, 2);
      const kept = before.room(3, 4);
      for (const entry of [gone, kept]) {
        entry.first.send({ type: 'room.start', game: WORD_GAME });
        play(
          { room: entry.room, clock: before.clock },
          [entry.first, entry.second],
          [true, true],
          8,
        );
      }
      const store = memoryStore();
      for (const { room } of [gone, kept]) {
        const saved = JSON.parse(JSON.stringify(room)) as ModeRoom;
        if (room === gone.room) (saved.match?.state as WordState).edition = REMOVED;
        store.set(saved);
      }
      expect(editions.editions.has(REMOVED)).toBe(false);
      const after = build(store);
      const [host] = gone.room.players;
      const back = after.connect(device(1), { room: gone.room.code, token: host?.token ?? '' });
      const stored = after.server.store.get(gone.room.code) as ModeRoom;
      const { hints } = gone.room.match?.state as WordState;
      expect((stored.match?.state as WordState).hints).toEqual(hints);
      // The first step that needs a score cannot run on another edition: the room ends when its hint time does.
      after.clock.advance(15 * 60_000);
      expect(after.server.store.get(gone.room.code)).toBeUndefined();
      expect(back.closed()).toEqual([{ type: 'closed', room: gone.room.code, reason: 'fault' }]);
      expect((stored.match?.state as WordState).hints).toEqual(hints);
      expect(errors).toHaveBeenCalledWith(
        'room failed',
        { room: gone.room.code },
        expect.any(Error),
      );
      const other = after.server.store.get(kept.room.code) as ModeRoom;
      expect((other.match?.state as WordState).phase).toBe('guesses');
      errors.mockRestore();
    });

    it('keeps a game dealt before the switch on the original table when the server restarts on the new default', () => {
      const original = editions.editions.get(LEGACY_WORD_EDITION);
      if (!original) throw new Error('the original edition is not shipped');
      // Dealt by a server that names no edition, as every game was before the switch.
      const before = build(memoryStore(), 5, null);
      const { room, first, second } = before.room();
      first.send({ type: 'room.start', game: WORD_GAME });
      // The old game starts with the envelopes.
      sendMove(room, first, { type: 'practice-done' });
      sendMove(room, second, { type: 'practice-done' });
      const { edition: _pinned, ...rest } = room.match?.state as WordState;
      expect(_pinned).toBe(LEGACY_WORD_EDITION);
      // A version-4 snapshot has no edition field at all.
      (room.match as { state: unknown }).state = rest;
      const head = play(
        { room, clock: before.clock },
        [first, second],
        [false, false],
        4,
        original,
      );
      const saved = JSON.parse(JSON.stringify(room)) as ModeRoom;
      const store = memoryStore();
      store.set(saved);
      const after = build(store);
      const restored = after.server.store.get(room.code) as ModeRoom;
      const [host, guest] = restored.players;
      const a = after.connect(device(1), { room: room.code, token: host?.token ?? '' });
      const b = after.connect(device(2), { room: room.code, token: guest?.token ?? '' });
      const tail = play(
        { room: restored, clock: after.clock },
        [a, b],
        [false, false],
        Infinity,
        original,
      );
      const end = restored.match?.state as WordState;
      expect(end.phase).toBe('finished');
      expect(end.edition).toBeUndefined();
      expect(head.actions).toHaveLength(4);
      // Every hint was read from the original table.
      expect(tail.hints.length).toBeGreaterThan(0);
      for (const hint of tail.hints) expect(hint.score).toBe(hint.table);
      // The next game of the same room is dealt from the current edition.
      finish(restored);
      a.send({ type: 'room.rematch' });
      a.send({ type: 'room.start', game: WORD_GAME });
      expect((restored.match?.state as WordState).edition).toBe(CURRENT_WORD_EDITION);
    });
  },
);
