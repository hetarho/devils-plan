import type { ServerMessage } from '@archive/contracts';
import type { AnyEngine, GameEngine } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import { createLobby, memoryStore } from '../rooms/index.ts';
import { sequenceIds } from '../rooms/testing.ts';
import { createHub } from '../ws/index.ts';
import { type MatchRoom, clearingStore, createMatches, createRoomTimers } from './index.ts';
import { manualTimerClock } from './testing.ts';

// A small take-away game standing in for the game ports: seats take 1 or 2 in turn until the pile of
// 6 is gone. A bot takes 1 a second after its turn opens; a human who lets 10 s pass takes 1.
interface Pile {
  bots: boolean[];
  taken: number[];
  turn: number;
  moves: number;
  dueAt: number;
  result: { scores: number[]; messages: string[]; pieces: number[] } | null;
}
interface Take {
  type: string;
  count?: unknown;
}

const TURN_MS = 10_000;
const BOT_MS = 1_000;
const PILE = 6;

function take(state: Pile, seat: number, count: number, now: number) {
  const next = structuredClone(state);
  next.taken[seat] = (next.taken[seat] ?? 0) + count;
  next.moves += 1;
  if (next.taken.reduce((a, b) => a + b, 0) >= PILE) {
    next.result = {
      scores: next.taken.map((value) => value / PILE),
      messages: next.taken.map((value) => `${String(value)}개`),
      pieces: next.taken.map((_, index) => Number(index === 0)),
    };
    return { state: next, deadline: null };
  }
  next.turn = (seat + 1) % next.taken.length;
  next.dueAt = now + (next.bots[next.turn] ? BOT_MS : TURN_MS);
  return { state: next, deadline: next.dueAt };
}

const pileEngine: GameEngine<Pile, Take, object, unknown> = {
  id: 'gem-exchange',
  version: 1,
  create(_options, _seed, seats, now) {
    const bots = seats.map((seat) => seat.bot);
    const dueAt = now + (bots[0] ? BOT_MS : TURN_MS);
    const state = { bots, taken: seats.map(() => 0), turn: 0, moves: 0, dueAt, result: null };
    return { state, deadline: dueAt };
  },
  act(state, seat, action, now) {
    if (seat !== state.turn) return { reason: '내 차례가 아니에요.' };
    if (action.count !== 1 && action.count !== 2) return { reason: '1개나 2개를 가져가세요.' };
    return take(state, seat, action.count, now);
  },
  advance(state, now) {
    if (state.result || now < state.dueAt) return { state, deadline: state.dueAt };
    return take(state, state.turn, 1, now);
  },
  leave(state) {
    return { state, deadline: state.dueAt };
  },
  view(state, viewer) {
    return {
      title: '더미',
      phase: state.result ? 'finished' : 'play',
      turn: `t${String(state.moves)}`,
      round: 1,
      dueAt: state.dueAt,
      mine: viewer === 'spectator' ? null : state.taken[viewer],
    };
  },
};

const START = 1_800_000_000_000;
const HOST = 'device-host-000001';
const GUEST = 'device-guest-00001';

function setup() {
  const clock = manualTimerClock(START);
  const timers = createRoomTimers(clock);
  const store = clearingStore(memoryStore(), timers);
  const lobby = createLobby({ clock, store, ids: sequenceIds() });
  let seeds = 7;
  let matchIds = 0;
  const published: string[] = [];
  const matches = createMatches({
    clock,
    store,
    timers,
    engines: new Map<string, AnyEngine>([['gem-exchange', pileEngine]]),
    random: () => seeds++,
    matchId: () => `match-${String(++matchIds)}`,
    publish: (room) => {
      published.push(room.code);
      hub.publish(room);
    },
  });
  const hub = createHub({
    lobby,
    version: 'test',
    handlers: matches.handlers(),
    view: (seat) => matches.view(seat),
  });
  const host = lobby.create({ title: '규칙 방', name: '호스트' }, HOST);
  const room = host.room as MatchRoom;

  function connect(deviceId: string, resume?: { room: string; token: string }) {
    const inbox: ServerMessage[] = [];
    const connection = hub.connect({ send: (message) => inbox.push(message) });
    const send = (message: object) => {
      connection.receive(JSON.stringify(message));
    };
    send({ type: 'hello', deviceId, version: 'test', ...(resume && { resume }) });
    const views = () => inbox.flatMap((message) => (message.type === 'view' ? [message.view] : []));
    return { inbox, send, views, last: () => views().at(-1) };
  }

  const a = connect(HOST, { room: room.code, token: host.token });
  const b = connect(GUEST);
  b.send({ type: 'room.join', room: room.code, name: '손님' });
  a.send({ type: 'room.seat', slot: 3, occupied: true });
  return { clock, timers, store, lobby, matches, room, host, a, b, published };
}

describe('match runtime', () => {
  it('starts through the engine, rejects privately, moves bots on the room timer and returns to the lobby', () => {
    const { clock, timers, room, a, b, published } = setup();

    b.send({ type: 'room.start', game: 'gem-exchange' });
    expect(b.inbox.at(-1)).toMatchObject({ type: 'error', message: '방장만 진행할 수 있습니다.' });

    a.send({ type: 'room.start', game: 'gem-exchange', difficulty: 'hard' });
    expect(room.stage).toBe('question');
    expect(room.match).toMatchObject({ id: 'match-1', gameId: 'gem-exchange', difficulty: 'hard' });
    expect(timers.dueAt(room.code)).toBe(START + TURN_MS);
    const opened = b.last();
    expect(opened).toMatchObject({ stage: 'question', gameId: 'gem-exchange', matchId: 'match-1' });
    expect(opened?.match).toMatchObject({ turn: 't0', mine: 0 });

    // Out of turn: only the author hears the engine's reason, and nothing changes (PLAY-8).
    const before = structuredClone(room.match?.state);
    const aSeen = a.inbox.length;
    b.send({
      type: 'game.act',
      matchId: 'match-1',
      gameIndex: 0,
      turn: 't0',
      action: { type: 'take', count: 1 },
    });
    expect(b.inbox.at(-1)).toEqual({
      type: 'rejected',
      request: 'game.act',
      reason: '내 차례가 아니에요.',
      code: 'invalid_move',
    });
    expect(a.inbox.length).toBe(aSeen);
    expect(room.match?.state).toEqual(before);

    // An action made on an earlier turn is refused as stale and answered with the current view.
    a.send({
      type: 'game.act',
      matchId: 'match-1',
      gameIndex: 0,
      turn: 't9',
      action: { type: 'take', count: 1 },
    });
    expect(a.inbox.at(-2)).toMatchObject({ type: 'rejected', code: 'stale_turn' });
    expect(a.inbox.at(-1)).toMatchObject({ type: 'view' });
    expect(room.match?.state).toEqual(before);

    clock.advance(2_000);
    a.send({
      type: 'game.act',
      matchId: 'match-1',
      gameIndex: 0,
      turn: 't0',
      action: { type: 'take', count: 2 },
    });
    expect(timers.dueAt(room.code)).toBe(START + 2_000 + TURN_MS);
    expect(b.last()?.match).toMatchObject({ turn: 't1', mine: 0 });
    b.send({
      type: 'game.act',
      matchId: 'match-1',
      gameIndex: 0,
      turn: 't1',
      action: { type: 'take', count: 2 },
    });
    expect(timers.dueAt(room.code)).toBe(START + 2_000 + BOT_MS);
    expect(clock.pending()).toBe(1);

    // The bot moves when the room's timer fires, with no client request.
    const pushed = published.length;
    clock.advance(BOT_MS);
    expect(published.length).toBe(pushed + 1);
    expect(a.last()?.match).toMatchObject({ turn: 't3' });
    expect(timers.dueAt(room.code)).toBe(START + 3_000 + TURN_MS);

    // The host's turn runs out: the countdown default ends the pile and the match settles.
    clock.advance(TURN_MS);
    expect(room.stage).toBe('finished');
    expect(timers.size()).toBe(0);
    expect(clock.pending()).toBe(0);
    const result = b.last();
    expect(result?.players.map((player) => [player.name, player.score, player.gameScores])).toEqual(
      [
        ['호스트', 0.5, [50]],
        ['손님', 2 / 6, [33]],
        ['컴퓨터 1', 1 / 6, [17]],
      ],
    );
    expect(result?.feedback).toEqual({ points: 2 / 6, message: '2개' });
    expect(result?.players[0]).toMatchObject({ pieces: 1, piecesEarned: 1, totalScore: 50 });

    // After the result the host returns the same members to the same lobby (PLAY-3).
    a.send({ type: 'room.rematch' });
    expect(b.last()).toMatchObject({ code: room.code, stage: 'lobby' });
    expect(b.last()?.players.map((player) => player.name)).toEqual(['호스트', '손님', '컴퓨터 1']);
    expect(room.match).toBeUndefined();
  });

  it('keeps at most one timer per room and clears it when the room is removed', () => {
    const { clock, timers, lobby, room, a, b } = setup();
    a.send({ type: 'room.start', game: 'gem-exchange' });
    expect(timers.size()).toBe(1);
    expect(clock.pending()).toBe(1);

    a.send({ type: 'game.act', gameIndex: 0, turn: 't0', action: { type: 'take', count: 1 } });
    expect(timers.size()).toBe(1);
    expect(clock.pending()).toBe(1);

    b.send({ type: 'room.leave' });
    expect(clock.pending()).toBe(1);
    const [host] = room.players;
    if (host) lobby.leave({ room, self: host });
    expect(timers.size()).toBe(0);
    expect(clock.pending()).toBe(0);
  });

  it('refuses a game whose port has not landed and leaves the lobby as it was', () => {
    const { room, a } = setup();
    a.send({ type: 'room.start', game: 'cube-count' });
    expect(a.inbox.at(-1)).toMatchObject({ type: 'error', message: '아직 준비 중인 게임이에요.' });
    expect(room.stage).toBe('lobby');
    expect(room.settings.games).toEqual([]);
  });
});
