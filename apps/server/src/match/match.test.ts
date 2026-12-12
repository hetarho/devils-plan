import { AI_BOTS, type ServerMessage, roomViewSchema } from '@archive/contracts';
import {
  type AnyEngine,
  type GameEngine,
  isRejection,
  loadEngine,
  wallGoAiActor,
  wallGoAiQuestion,
  wallGoBuiltInActions,
} from '@archive/engine';
import { beforeAll, describe, expect, it } from 'vitest';
import { createLobby, memoryStore } from '../rooms/index.ts';
import { sequenceIds } from '../rooms/testing.ts';
import { createHub } from '../ws/index.ts';
import {
  AI_CONFIG,
  type AiTurnDeps,
  NOTICE_FAILED,
  NOTICE_NO_KEY,
  bestOption,
  inPhaseOrder,
} from './ai-turns.ts';
import {
  type DecisionClient,
  type DecisionRequest,
  type DecisionResult,
  fakeDecisionClient,
  missingKeyClient,
} from './decisions.ts';
import { type MatchRoom, clearingStore, createMatches, createRoomTimers } from './index.ts';
import { manualTimerClock } from './testing.ts';

// A small take-away game standing in for the game ports: seats take 1 or 2 in turn until the pile of
// 6 is gone. A bot takes 1 a second after its turn opens; a human who lets 10 s pass takes 1.
interface Pile {
  bots: boolean[];
  taken: number[];
  seat: number;
  phase: string;
  round: number;
  turn: number;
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
  next.turn += 1;
  next.phase = 'play';
  if (next.taken.reduce((a, b) => a + b, 0) >= PILE) {
    next.result = {
      scores: next.taken.map((value) => value / PILE),
      messages: next.taken.map((value) => `${String(value)}개`),
      pieces: next.taken.map((_, index) => Number(index === 0)),
    };
    next.phase = 'finished';
    return { state: next, deadline: null };
  }
  next.seat = (seat + 1) % next.taken.length;
  next.dueAt = now + (next.bots[next.seat] ? BOT_MS : TURN_MS);
  return { state: next, deadline: next.dueAt };
}

const pileEngine: GameEngine<Pile, Take, object, unknown> & { points(state: Pile): number[] } = {
  id: 'gem-exchange',
  version: 1,
  create(_options, _seed, seats, now) {
    const bots = seats.map((seat) => seat.bot);
    const dueAt = now + (bots[0] ? BOT_MS : TURN_MS);
    const state = {
      bots,
      taken: seats.map(() => 0),
      seat: 0,
      phase: 'play',
      round: 1,
      turn: 0,
      dueAt,
      result: null,
    };
    return { state, deadline: dueAt };
  },
  act(state, seat, action, now) {
    if (seat !== state.seat) return { reason: '내 차례가 아니에요.' };
    if (action.count !== 1 && action.count !== 2) return { reason: '1개나 2개를 가져가세요.' };
    return take(state, seat, action.count, now);
  },
  advance(state, now) {
    if (state.result || now < state.dueAt) return { state, deadline: state.dueAt };
    return take(state, state.seat, 1, now);
  },
  leave(state) {
    return { state, deadline: state.dueAt };
  },
  points: (state) => state.taken,
  view(state, viewer) {
    return {
      title: '더미',
      phase: state.phase,
      dueAt: state.dueAt,
      mine: viewer === 'spectator' ? null : state.taken[viewer],
    };
  },
};

const START = 1_800_000_000_000;
const HOST = 'device-host-000001';
const GUEST = 'device-guest-00001';

function setup(
  engines?: ReadonlyMap<string, AnyEngine>,
  decisions?: DecisionClient,
  aiOptions?: AiTurnDeps['options'],
  aiBuiltIn?: AiTurnDeps['builtIn'],
) {
  const clock = manualTimerClock(START);
  const timers = createRoomTimers(clock);
  const store = clearingStore(memoryStore(), timers);
  const lobby = createLobby({ clock, store, ids: sequenceIds() });
  let seeds = 7;
  let matchIds = 0;
  const published: string[] = [];
  /** What the room's admins were told, in order. */
  const notices: { room: string; text: string }[] = [];
  const matches = createMatches({
    clock,
    store,
    timers,
    engines: engines ?? new Map<string, AnyEngine>([['gem-exchange', pileEngine]]),
    random: () => seeds++,
    matchId: () => `match-${String(++matchIds)}`,
    publish: (room) => {
      published.push(room.code);
      hub.publish(room);
    },
    notifyAdmins: (room, text) => {
      notices.push({ room: room.code, text });
    },
    ...(decisions && { decisions }),
    ...(aiOptions && { aiOptions }),
    ...(aiBuiltIn && { aiBuiltIn }),
  });
  const hub = createHub({
    lobby,
    version: 'test',
    handlers: matches.handlers(),
    view: (seat) => matches.view(seat),
    onAbsent: (seat) => {
      matches.absent(seat);
    },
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
    const close = () => {
      connection.close();
    };
    return { inbox, send, views, last: () => views().at(-1), close };
  }

  const a = connect(HOST, { room: room.code, token: host.token });
  const b = connect(GUEST);
  b.send({ type: 'room.join', room: room.code, name: '손님' });
  a.send({ type: 'room.seat', slot: 3, occupied: true });
  return { clock, timers, store, lobby, matches, room, host, a, b, published, notices };
}

describe('match runtime', () => {
  it('starts through the engine, rejects privately, moves bots on the room timer and returns to the lobby', () => {
    const { clock, timers, room, a, b, published } = setup();

    b.send({ type: 'room.start', game: 'gem-exchange' });
    expect(b.inbox.at(-1)).toMatchObject({ type: 'error', message: '방장만 진행할 수 있습니다.' });

    a.send({ type: 'room.start', game: 'gem-exchange', difficulty: 'hard' });
    expect(room.stage).toBe('question');
    expect(room.match).toMatchObject({ id: 'match-1', gameId: 'gem-exchange', difficulty: '5' });
    expect(timers.dueAt(room.code)).toBe(START + TURN_MS);
    const opened = b.last();
    expect(opened).toMatchObject({ stage: 'question', gameId: 'gem-exchange', matchId: 'match-1' });
    expect(opened?.match).toMatchObject({ turn: 'play/1/0', mine: 0 });

    // Out of turn: only the author hears the engine's reason, and nothing changes (PLAY-8).
    const before = structuredClone(room.match?.state);
    const aSeen = a.inbox.length;
    b.send({
      type: 'game.act',
      matchId: 'match-1',
      gameIndex: 0,
      turn: 'play/1/0',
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
      turn: 'play/1/9',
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
      turn: 'play/1/0',
      action: { type: 'take', count: 2 },
    });
    expect(timers.dueAt(room.code)).toBe(START + 2_000 + TURN_MS);
    expect(b.last()?.match).toMatchObject({ turn: 'play/1/1', mine: 0 });
    b.send({
      type: 'game.act',
      matchId: 'match-1',
      gameIndex: 0,
      turn: 'play/1/1',
      action: { type: 'take', count: 2 },
    });
    expect(timers.dueAt(room.code)).toBe(START + 2_000 + BOT_MS);
    expect(clock.pending()).toBe(1);

    // The bot moves when the room's timer fires, with no client request.
    const pushed = published.length;
    clock.advance(BOT_MS);
    expect(published.length).toBe(pushed + 1);
    expect(a.last()?.match).toMatchObject({ turn: 'play/1/3' });
    // While the match runs every seat carries its own points; the room's score waits for the end (PLAY-10).
    expect(
      a.last()?.players.map((player) => [player.name, player.matchPoints, player.totalScore]),
    ).toEqual([
      ['호스트', 2, 0],
      ['손님', 2, 0],
      ['컴퓨터 1', 1, 0],
    ]);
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
    expect(result?.players.some((player) => player.matchPoints !== undefined)).toBe(false);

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

    a.send({
      type: 'game.act',
      gameIndex: 0,
      turn: 'play/1/0',
      action: { type: 'take', count: 1 },
    });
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

  it('carries the turn key and round in the match view of a ported game and checks the same key (PLAY-8)', async () => {
    const spot = await loadEngine('spot-diff');
    const { clock, room, matches, host, a, b } = setup(new Map([['spot-diff', spot]]));
    a.send({ type: 'room.start', game: 'spot-diff' });
    expect(room.stage).toBe('question');
    const state = () => room.match?.state as { phase: string; round: number; turn: number };
    const key = () => `${state().phase}/${String(state().round)}/${String(state().turn)}`;

    // A seat and a spectator both get a view that passes the room view schema.
    const ghost = { ...host.self, id: 'watcher-device-01' };
    for (const view of [
      matches.view({ room, self: host.self }),
      matches.view({ room, self: ghost }),
    ]) {
      expect(roomViewSchema.safeParse(view).success).toBe(true);
      expect(view.match).toMatchObject({ turn: key(), round: state().round || 1 });
    }
    expect(matches.view({ room, self: ghost }).playing).toBe(false);
    const first = key();
    expect(a.last()?.match).toMatchObject({ turn: first });

    // An action that echoes the view's turn is applied.
    a.send({
      type: 'game.act',
      matchId: 'match-1',
      gameIndex: 0,
      turn: first,
      action: { type: 'ready' },
    });
    expect(a.inbox.some((message) => message.type === 'rejected')).toBe(false);
    const seats = () => (room.match?.state as { seats: { ready: boolean }[] }).seats;
    expect(seats()[0]?.ready).toBe(true);

    // Once the seats are ready and the timer fires the match moves on; an action echoing the earlier turn is refused untouched.
    b.send({
      type: 'game.act',
      matchId: 'match-1',
      gameIndex: 0,
      turn: first,
      action: { type: 'ready' },
    });
    clock.advance(30_000);
    expect(key()).not.toBe(first);
    const before = structuredClone(room.match?.state);
    a.send({
      type: 'game.act',
      matchId: 'match-1',
      gameIndex: 0,
      turn: first,
      action: { type: 'ready' },
    });
    expect(a.inbox.at(-2)).toMatchObject({ type: 'rejected', code: 'stale_turn' });
    expect(a.inbox.at(-1)).toMatchObject({ type: 'view' });
    expect(room.match?.state).toEqual(before);
  });
  it('accepts the Gomoku revision shown to the player and rejects that revision after it changes', async () => {
    const gomoku = await loadEngine('link-auction');
    const { room, a, b } = setup(new Map([['link-auction', gomoku]]));
    a.send({ type: 'room.seat', slot: 3, occupied: false });
    a.send({ type: 'room.start', game: 'link-auction' });
    expect(a.inbox.at(-1)).toMatchObject({ type: 'view', view: { gameId: 'link-auction' } });
    const view = roomViewSchema.parse(a.last()).gomoku as {
      phase: string;
      round: number;
      turn: number;
      activeId: string | null;
      seats: { id: string; name: string }[];
    };
    expect(view).toMatchObject({ phase: 'target', round: 1, turn: 1 });
    const selector = view.seats.find((seat) => seat.id === view.activeId);
    const player = selector?.name === '호스트' ? a : b;

    const message = {
      type: 'game.act',
      matchId: 'match-1',
      gameIndex: 0,
      turn: `${view.phase}/${String(view.round)}/${String(view.turn)}`,
      action: { type: 'target', action: 'target', start: 0, end: 2 },
    };
    player.send(message);
    expect(player.last()?.gomoku).toMatchObject({ phase: 'bid', turn: 2, marks: [0, 1, 2] });

    const before = structuredClone(room.match?.state);
    player.send(message);
    expect(player.inbox.at(-2)).toMatchObject({ type: 'rejected', code: 'stale_turn' });
    expect(room.match?.state).toEqual(before);
  });

  it('plays a quiz game through its own requests: the round fields sit at the room root, the puzzle alone under `puzzle`', async () => {
    const cube = await loadEngine('cube-count');
    const { room, matches, host, a, b } = setup(new Map([['cube-count', cube]]));
    a.send({ type: 'room.start', game: 'cube-count' });
    const first = matches.view({ room, self: host.self });
    expect(roomViewSchema.safeParse(first).success).toBe(true);
    expect(first).toMatchObject({ stage: 'question', round: 0, submitted: false });
    expect(first.puzzle).toMatchObject({ input: { mode: 'number' } });
    expect(first.puzzle).not.toHaveProperty('stage');

    // A wrong guess is refused to its author as a lock, not as a rejection of the request.
    const round = { matchId: 'match-1', gameIndex: 0, round: 0 };
    const sample = (room.match?.state as { quiz: { sample: number }[] }).quiz[0]?.sample ?? 0;
    a.send({ type: 'game.answer', ...round, value: sample + 1 });
    expect(a.inbox.some((message) => message.type === 'rejected')).toBe(false);
    expect(matches.view({ room, self: host.self }).lockedUntil).toBeGreaterThan(0);

    // A request for another round is stale and leaves the game as it was.
    const before = structuredClone(room.match?.state);
    a.send({ type: 'game.answer', ...round, round: 5, value: sample });
    expect(a.inbox.at(-1)).toMatchObject({ type: 'rejected', request: 'game.answer' });
    expect(room.match?.state).toEqual(before);

    // Once the host leaves, the first remaining row still answers for the second quiz slot.
    matches.leave(host);
    a.send({ type: 'room.leave' });
    b.send({ type: 'game.answer', ...round, value: sample });
    expect(b.last()?.players).toMatchObject([
      { slot: 2, submitted: true, solveRank: 1 },
      { slot: 3, submitted: false, solveRank: null },
    ]);
  });
});

// AI seats play Wall Go through the injected decision client (ADMIN-3, ADMIN-4). The fake client answers from the
// options it was sent, so no test touches the network or waits on a real timer.
describe('AI seats', () => {
  type Wall = Parameters<typeof wallGoAiActor>[0];
  let wall: AnyEngine;
  beforeAll(async () => {
    wall = await loadEngine('boundary');
  });

  const flush = () =>
    new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  const never = () => new Promise<DecisionResult>(() => undefined);
  function deferred() {
    let resolve: (result: DecisionResult) => void = () => undefined;
    const promise = new Promise<DecisionResult>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }
  const rank = (ids: Record<string, number>): DecisionResult => ({
    ok: true,
    ranking: Object.entries(ids).map(([id, probability]) => ({ id, probability })),
  });
  const stateOf = (room: MatchRoom) => room.match?.state as Wall;
  /**
   * Plays the table on until `asked` holds: a move turn whose question holds one option plays without a request, its
   * wall a step later (ADMIN-3, ADMIN-9), and the expert search lists one option on the opening turns (GAMES-14, T276).
   */
  /** 1 when the move turn now open asks its model, 0 when its question holds one option and plays without asking. */
  const asksNow = (room: MatchRoom): number => {
    const state = stateOf(room);
    return state.phase === 'move' &&
      wallGoAiActor(state) !== null &&
      questionOf(state).options.length > 1
      ? 1
      : 0;
  };
  async function untilAsked(clock: { advance: (ms: number) => void }, asked: () => boolean) {
    await flush();
    for (let step = 0; step < 40 && !asked(); step += 1) {
      clock.advance(AI_CONFIG.wallDelayMs);
      await flush();
    }
  }
  /** The engine's question for the seat in turn: what an AI seat is sent (ADMIN-8). */
  const questionOf = (state: Wall) => {
    const question = wallGoAiQuestion(state);
    if (!question) throw new Error('no question');
    return question;
  };

  /** The state `actions` lead to from `state`, through the engine's own `act` as a person's move would. */
  function after(state: Wall, seat: number, actions: readonly unknown[], now = START): unknown {
    let current: unknown = state;
    for (const action of actions) {
      const next = wall.act(current, seat, action, now);
      if (isRejection(next)) throw new Error(next.reason);
      current = next.state;
    }
    return current;
  }

  /** A table whose seats all hold an AI choice: the host and the guest, plus the computer seat when `seats` is 3. */
  function table(decisions: DecisionClient, seats = 2, aiOptions?: AiTurnDeps['options']) {
    const engines = new Map<string, AnyEngine>([
      ['gem-exchange', pileEngine],
      ['boundary', wall],
    ]);
    const ready = setup(engines, decisions, aiOptions);
    if (seats === 2) ready.a.send({ type: 'room.seat', slot: 3, occupied: false });
    ready.room.players.forEach((player, index) => {
      player.bot = true;
      player.botAi = AI_BOTS[index]?.id ?? 'ai-jev';
    });
    return ready;
  }

  it('marks AI seats ai at expert and refuses any other game while a seat holds one (ADMIN-2)', () => {
    const { room, a } = setup(
      new Map<string, AnyEngine>([
        ['gem-exchange', pileEngine],
        ['boundary', wall],
      ]),
    );
    const bot = room.players[2];
    if (!bot) throw new Error('no computer seat');
    bot.botAi = 'ai-jev';
    const before = structuredClone(room);
    a.send({ type: 'room.start', game: 'gem-exchange' });
    expect(a.inbox.at(-1)).toEqual({
      type: 'error',
      message: 'AI 좌석은 벽바둑에서만 쓸 수 있어요. 좌석 난이도를 바꿔 주세요.',
      request: 'room.start',
    });
    expect(room).toEqual(before);

    // The practice fill counts as a choice too, for the computer seats without their own.
    delete bot.botAi;
    room.settings.botAi = 'ai-pplx';
    const filled = structuredClone(room);
    a.send({ type: 'room.start', game: 'gem-exchange' });
    expect(a.inbox.at(-1)).toMatchObject({ type: 'error', request: 'room.start' });
    expect(room).toEqual(filled);

    a.send({ type: 'room.start', game: 'boundary' });
    expect(room.stage).toBe('question');
    const seats = stateOf(room).seats;
    const byName = (name: string) => seats.find((seat) => seat.name === name);
    expect(byName('컴퓨터 1')).toMatchObject({ bot: true, ai: true, botDifficulty: 'expert' });
    expect(byName('호스트')?.ai).toBeUndefined();
    expect(byName('손님')?.ai).toBeUndefined();

    // Without an AI choice any game starts as before.
    a.send({ type: 'room.leave' });
    const plain = setup();
    plain.a.send({ type: 'room.start', game: 'gem-exchange' });
    expect(plain.room.stage).toBe('question');
  });

  it('plays exactly the option the client ranks highest through the engine act path (ADMIN-3)', async () => {
    let asked = 0;
    const client = fakeDecisionClient((request) => {
      asked += 1;
      // An id outside the list never wins, however likely the client calls it.
      return asked === 1 ? rank({ [request.options[1]?.id ?? '']: 0.9, nope: 1 }) : never();
    });
    const { room, a } = table(client);
    a.send({ type: 'room.start', game: 'boundary' });
    const first = structuredClone(stateOf(room));
    const seat = wallGoAiActor(first);
    if (seat === null) throw new Error('the first turn is not an AI turn');
    const question = questionOf(first);
    const chosen = question.options[1];
    if (!chosen) throw new Error('no second option');

    await flush();
    expect(room.match?.state).toEqual(after(first, seat, chosen.actions));

    // The request carries the engine's question for this seat and its best options, and nothing else.
    const [request] = client.requests;
    const player = room.players[seat];
    const bot = AI_BOTS.find((entry) => entry.id === player?.botAi);
    expect(request?.model).toBe(bot?.model);
    expect(request?.api).toBe(bot?.api);
    expect(request?.options.length).toBeLessThanOrEqual(3);
    expect(request?.options).toEqual(question.options.map(({ id, text }) => ({ id, text })));
    expect(request?.context).toBe(question.context);
    expect(request?.context).not.toContain('activeId');
    expect(request?.context).not.toContain('{"');
    for (const entry of room.players) {
      expect(request?.context).not.toContain(entry.token ?? '\u0000');
      expect(request?.context).not.toContain(entry.deviceId ?? '\u0000');
    }
    // The next seat's turn opened one request, and only one.
    expect(client.requests).toHaveLength(2);
  });

  it('plays the option a chat answer names, a one-entry ranking, in two steps (ADMIN-3, ADMIN-9)', async () => {
    let moveTurn: { before: Wall; request: DecisionRequest } | undefined;
    const client = fakeDecisionClient((request) => {
      if (stateOf(ready.room).phase === 'move') {
        moveTurn ??= { before: structuredClone(stateOf(ready.room)), request };
        // A later move turn waits for ever once the first is captured.
        if (moveTurn.request !== request) return never();
      }
      return rank({ [request.options[0]?.id ?? '']: 1 });
    });
    const ready = table(client);
    // Both seats ask a chat model.
    for (const player of ready.room.players) player.botAi = 'ai-qwen';
    ready.a.send({ type: 'room.start', game: 'boundary' });
    await untilAsked(ready.clock, () => moveTurn !== undefined);
    if (!moveTurn) throw new Error('no AI move turn');
    expect(client.requests[0]).toMatchObject({ api: 'chat', model: 'qwen/qwen4-35b-a3b' });
    const { before } = moveTurn;
    const seat = wallGoAiActor(before);
    if (seat === null) throw new Error('no AI move turn');
    const [move, built] = questionOf(before).options[0]?.actions ?? [];
    const moved = after(before, seat, [move]);
    // The move shows at once, its wall a step later.
    const now = ready.clock.now();
    expect(ready.room.match?.state).toEqual(moved);
    ready.clock.advance(AI_CONFIG.wallDelayMs);
    expect(ready.room.match?.state).toEqual(
      after(moved as Wall, seat, [built], now + AI_CONFIG.wallDelayMs),
    );
  });

  it(
    'finishes an all-AI table that mixes three models with a valid result',
    { timeout: 60_000 },
    async () => {
      let turns = 0;
      const texts: string[] = [];
      const client = fakeDecisionClient((request) => {
        turns += 1;
        const pick = (turns * 7) % request.options.length;
        texts.push(request.options[pick]?.text ?? '');
        return rank(
          Object.fromEntries(
            request.options.map((option, index) => [option.id, index === pick ? 0.9 : 0.01]),
          ),
        );
      });
      const { clock, room, a } = table(client, 3);
      a.send({ type: 'room.start', game: 'boundary' });
      await flush();
      // Each turn's wall plays one step after its move.
      for (let step = 0; step < 400 && room.stage !== 'finished'; step += 1) {
        clock.advance(AI_CONFIG.wallDelayMs);
        await flush();
      }

      expect(room.stage).toBe('finished');
      const scores = room.match?.result?.scores ?? [];
      expect(scores).toHaveLength(3);
      expect(scores.every((score) => score >= 0 && score <= 1)).toBe(true);
      expect(new Set(client.requests.map((request) => request.model))).toEqual(
        new Set(AI_BOTS.slice(0, 3).map((bot) => bot.model)),
      );
      // A turn offered each move with its wall, and the whole turn was played from one answer.
      expect(texts.some((text) => /^move .*, wall /.test(text))).toBe(true);
      expect(clock.pending()).toBe(0);
    },
  );

  it.each([
    ['a missing key', () => ({ ok: false, reason: 'no-key' }) as const, NOTICE_NO_KEY],
    ['a failed call', () => ({ ok: false, reason: 'failed' }) as const, NOTICE_FAILED],
    [
      'a thrown error',
      () => {
        throw new Error('boom');
      },
      NOTICE_FAILED,
    ],
    ['an unknown option id', () => rank({ nope: 1, '9999': 1 }), NOTICE_FAILED],
  ] as const)(
    'plays the built-in move and tells the admins when it gets %s',
    async (_name, answer, text) => {
      let asked = 0;
      const client = fakeDecisionClient(() => (++asked === 1 ? answer() : never()));
      const { room, a, notices } = table(client);
      a.send({ type: 'room.start', game: 'boundary' });
      const first = structuredClone(stateOf(room));
      const seat = wallGoAiActor(first);
      if (seat === null) throw new Error('the first turn is not an AI turn');

      await flush();
      expect(room.match?.state).toEqual(after(first, seat, wallGoBuiltInActions(first)));
      expect(notices).toEqual([{ room: room.code, text }]);
    },
  );

  it('plays the built-in move once the answer is later than the timeout and drops the late answer', async () => {
    const late = deferred();
    let asked = 0;
    const client = fakeDecisionClient(() => (++asked === 1 ? late.promise : never()));
    const { clock, room, a, notices } = table(client);
    a.send({ type: 'room.start', game: 'boundary' });
    const first = structuredClone(stateOf(room));
    const seat = wallGoAiActor(first);
    if (seat === null) throw new Error('the first turn is not an AI turn');

    clock.advance(AI_CONFIG.timeoutMs - 1);
    expect(room.match?.state).toEqual(first);
    expect(notices).toEqual([]);
    clock.advance(1);
    expect(room.match?.state).toEqual(
      after(first, seat, wallGoBuiltInActions(first), START + AI_CONFIG.timeoutMs),
    );
    expect(notices).toEqual([{ room: room.code, text: NOTICE_FAILED }]);
    expect(client.requests[0]?.signal.aborted).toBe(true);

    const played = structuredClone(room.match?.state);
    late.resolve(rank({ '0': 1 }));
    await flush();
    expect(room.match?.state).toEqual(played);
    expect(notices).toHaveLength(1);
    expect(client.requests).toHaveLength(2);
  });

  it('keeps one request in flight and drops an answer for a match that ended or restarted', async () => {
    const answers: ReturnType<typeof deferred>[] = [];
    const client = fakeDecisionClient(() => {
      const next = deferred();
      answers.push(next);
      return next.promise;
    });
    const { room, a, matches, host, notices } = table(client);
    a.send({ type: 'room.start', game: 'boundary' });
    expect(client.requests).toHaveLength(1);
    matches.resume(room);
    matches.resume(room);
    expect(client.requests).toHaveLength(1);

    // The match ends while the answer is on its way: it is dropped.
    const [guest] = room.players.filter((player) => player !== host.self);
    if (!guest) throw new Error('no guest');
    matches.leave({ room, self: guest });
    expect(room.stage).toBe('finished');
    const ended = structuredClone(room.match?.state);
    answers[0]?.resolve(rank({ '0': 1 }));
    await flush();
    expect(room.match?.state).toEqual(ended);
    expect(client.requests).toHaveLength(1);

    // A restarted match asks for itself; the first match's answer, even if it came now, would not move it.
    matches.rematch(host);
    matches.start(host, { game: 'boundary' });
    expect(room.match?.id).toBe('match-2');
    expect(client.requests).toHaveLength(2);
    const second = structuredClone(room.match?.state);
    await flush();
    expect(room.match?.state).toEqual(second);
    answers[1]?.resolve(rank({ [client.requests[1]?.options[0]?.id ?? '']: 1 }));
    await flush();
    expect(room.match?.state).not.toEqual(second);
    expect(notices).toEqual([]);
  });

  type Answer = (request: DecisionRequest) => DecisionResult | Promise<DecisionResult>;
  /** The first listed option that breaks no wall, so the move leaves the walls as they were. */
  const plain = <T extends { id: string; text: string }>(options: readonly T[]) =>
    options.find((option) => option.text.startsWith('move ') && !option.text.includes('break'));

  /**
   * A two-seat AI table played up to its first move-and-wall turn: placements take the first option at once, that
   * turn's request is answered by `answer` once `release` runs, and every later move turn waits for ever.
   */
  async function moveTable(answer: Answer, aiOptions?: AiTurnDeps['options']) {
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const moves: DecisionRequest[] = [];
    const client = fakeDecisionClient(async (request) => {
      if (request.options.some((option) => option.text.startsWith('place ')))
        return rank({ [request.options[0]?.id ?? '']: 1 });
      moves.push(request);
      if (moves.length > 1) return never();
      await gate;
      return answer(request);
    });
    const ready = table(client, 2, aiOptions);
    ready.a.send({ type: 'room.start', game: 'boundary' });
    await untilAsked(ready.clock, () => moves.length > 0);
    const first = structuredClone(stateOf(ready.room));
    const seat = wallGoAiActor(first);
    if (first.phase !== 'move' || seat === null) throw new Error('no AI move turn');
    // when the asked turn opened: the turns before it played without asking
    const at = ready.clock.now();
    const release = async () => {
      open();
      await flush();
    };
    return { ...ready, client, moves, first, seat, release, at };
  }

  it("plays a turn option's move, then its held wall a step later, from one request (ADMIN-9)", async () => {
    const { clock, room, a, first, seat, moves, published, notices, release, at } = await moveTable(
      (request) => rank({ [plain(request.options)?.id ?? 'nope']: 1 }),
    );
    const option = plain(questionOf(first).options);
    if (!option) throw new Error('no plain move');
    const [move, built] = option.actions;
    const before = published.length;

    await release();
    const moved = after(first, seat, [move]) as Wall;
    expect(room.match?.state).toEqual(moved);
    expect(moved).toMatchObject({ phase: 'wall', walls: first.walls });
    expect(moved.pieces).not.toEqual(first.pieces);
    expect(published).toHaveLength(before + 1);
    expect(a.last()?.wall).toMatchObject({
      phase: 'wall',
      walls: first.walls,
      pieces: moved.pieces,
    });

    clock.advance(AI_CONFIG.wallDelayMs - 1);
    expect(room.match?.state).toEqual(moved);
    expect(moves).toHaveLength(1);
    clock.advance(1);
    const walled = after(moved, seat, [built], at + AI_CONFIG.wallDelayMs) as Wall;
    expect(room.match?.state).toEqual(walled);
    expect(walled.walls).toHaveLength(first.walls.length + 1);
    expect(published).toHaveLength(before + 2);
    expect(a.last()?.wall).toMatchObject({ walls: walled.walls });
    // The wall step asked nothing: the only later request is the next seat's own move turn, when it asks.
    expect(moves).toHaveLength(1 + asksNow(room));
    expect(
      moves.slice(1).every((turn) => turn.options.every((entry) => entry.text.startsWith('move '))),
    ).toBe(true);
    expect(notices).toEqual([]);
  });

  it('plays a one-option question without asking the model or noticing, move then wall (ADMIN-3, ADMIN-9)', async () => {
    let first: Wall | undefined;
    // Every move turn holds one option, the question's first; placements keep the question's own.
    const one: AiTurnDeps['options'] = (state) => {
      const { options } = questionOf(state);
      if (state.phase !== 'move') return options;
      first ??= structuredClone(state);
      return options.slice(0, 1);
    };
    const client = fakeDecisionClient((request) => rank({ [request.options[0]?.id ?? '']: 1 }));
    const { clock, room, a, published, notices } = table(client, 2, one);
    a.send({ type: 'room.start', game: 'boundary' });
    await flush();
    if (!first) throw new Error('no AI move turn');
    const seat = wallGoAiActor(first);
    if (seat === null) throw new Error('no AI move turn');
    const [move, built] = questionOf(first).options[0]?.actions ?? [];
    const moved = after(first, seat, [move]) as Wall;
    // The move shows at once without a request; the wall a step later.
    expect(room.match?.state).toEqual(moved);
    // Only placements were asked: the client saw no move turn.
    expect(client.requests.length).toBeGreaterThan(0);
    expect(client.requests.every((request) => request.options[0]?.text.startsWith('place '))).toBe(
      true,
    );
    const before = published.length;
    clock.advance(AI_CONFIG.wallDelayMs - 1);
    expect(room.match?.state).toEqual(moved);
    clock.advance(1);
    expect(room.match?.state).toEqual(after(moved, seat, [built], START + AI_CONFIG.wallDelayMs));
    expect(published).toHaveLength(before + 1);
    expect(client.requests.some((request) => request.options[0]?.text.startsWith('move '))).toBe(
      false,
    );
    expect(notices).toEqual([]);
  });

  it('falls back with the keyless notice whatever the option count (ADMIN-3, ADMIN-4)', async () => {
    const one: AiTurnDeps['options'] = (state) => questionOf(state).options.slice(0, 1);
    const { room, a, notices } = table(missingKeyClient, 2, one);
    a.send({ type: 'room.start', game: 'boundary' });
    await flush();
    expect(notices.length).toBeGreaterThan(0);
    expect(
      notices.every((notice) => notice.room === room.code && notice.text === NOTICE_NO_KEY),
    ).toBe(true);
  });

  /** The `expert` move plays now, its wall a step later, with one admin notice. */
  function expectFallbackInTwoSteps(
    ready: Awaited<ReturnType<typeof moveTable>>,
    text: string,
    now = ready.at,
  ) {
    const { clock, room, first, seat, moves, published, notices } = ready;
    const [move, built] = wallGoBuiltInActions(first);
    const moved = after(first, seat, [move], now);
    expect(room.match?.state).toEqual(moved);
    expect(stateOf(room).phase).toBe('wall');
    expect(notices).toEqual([{ room: room.code, text }]);
    const before = published.length;
    clock.advance(AI_CONFIG.wallDelayMs - 1);
    expect(room.match?.state).toEqual(moved);
    clock.advance(1);
    expect(room.match?.state).toEqual(
      after(moved as Wall, seat, [built], now + AI_CONFIG.wallDelayMs),
    );
    expect(published).toHaveLength(before + 1);
    expect(notices).toHaveLength(1);
    expect(moves).toHaveLength(1 + asksNow(room));
  }

  it.each([
    ['a missing key', () => ({ ok: false, reason: 'no-key' }) as const, NOTICE_NO_KEY],
    ['a failed answer', () => ({ ok: false, reason: 'failed' }) as const, NOTICE_FAILED],
  ] as const)('falls back in two steps on %s (ADMIN-4, ADMIN-9)', async (_name, answer, text) => {
    const ready = await moveTable(answer);
    await ready.release();
    expectFallbackInTwoSteps(ready, text);
  });

  it('falls back in two steps after the timeout (ADMIN-4, ADMIN-9)', async () => {
    const ready = await moveTable(() => never());
    await ready.release();
    expect(ready.room.match?.state).toEqual(ready.first);
    ready.clock.advance(AI_CONFIG.timeoutMs);
    expectFallbackInTwoSteps(ready, NOTICE_FAILED, ready.at + AI_CONFIG.timeoutMs);
  });

  it('plays none of an option out of the phase order and falls back in two steps (ADMIN-4)', async () => {
    // A wall before its move: the engine never lists one, so the option source offers it on every asked move turn
    // (a one-option turn plays without asking, ADMIN-3).
    const wallFirst: AiTurnDeps['options'] = (state) =>
      questionOf(state).options.map((option, _, options) =>
        state.phase === 'move' && options.length > 1
          ? {
              ...option,
              text: `wall first: ${option.text}`,
              actions: [...option.actions].reverse(),
            }
          : option,
      );
    const ready = await moveTable(
      (request) => rank({ [request.options[0]?.id ?? '']: 1 }),
      wallFirst,
    );
    expect(ready.moves[0]?.options[0]?.text).toMatch(/^wall first: move /);
    await ready.release();
    expectFallbackInTwoSteps(ready, NOTICE_FAILED);
  });

  it.each([
    ['a failed answer', 'failed'],
    ['the timeout', 'timeout'],
  ] as const)(
    "plays the question's o1 on a four-seat classic table after %s without searching again (ADMIN-4, ADMIN-8, ADMIN-9)",
    async (_name, how) => {
      let builtInCalls = 0;
      let expert: readonly unknown[] | undefined;
      let moves = 0;
      let at = 0;
      let before: Wall | undefined;
      const ref: { room?: MatchRoom; clock?: { now: () => number } } = {};
      const client = fakeDecisionClient((request) => {
        if (request.options.some((option) => option.text.startsWith('place ')))
          return rank({ [request.options[0]?.id ?? '']: 1 });
        moves += 1;
        if (moves > 1) return never();
        // The turn that asks lists several options; its first is the `expert` move with its wall.
        expect(request.options.length).toBeGreaterThan(1);
        if (!ref.room) throw new Error('no room yet');
        before = structuredClone(stateOf(ref.room));
        expert = questionOf(before).options[0]?.actions;
        at = ref.clock?.now() ?? 0;
        return how === 'failed' ? ({ ok: false, reason: 'failed' } as const) : never();
      });
      const ready = setup(
        new Map<string, AnyEngine>([
          ['gem-exchange', pileEngine],
          ['boundary', wall],
        ]),
        client,
        undefined,
        (state) => {
          builtInCalls += 1;
          return wallGoBuiltInActions(state);
        },
      );
      ref.room = ready.room;
      ref.clock = ready.clock;
      ready.a.send({ type: 'room.seat', slot: 4, occupied: true });
      ready.room.players.forEach((player, index) => {
        player.bot = true;
        player.botAi = AI_BOTS[index]?.id ?? 'ai-jev';
      });
      ready.a.send({
        type: 'room.start',
        game: 'boundary',
        matchVariant: 'classic',
        entry: 'boundary-classic',
      });
      expect(ready.room.stage).toBe('question');
      expect(stateOf(ready.room).seats).toHaveLength(4);
      await untilAsked(ready.clock, () => moves > 0);
      if (!before || !expert) throw new Error('no asked move turn');
      const seat = wallGoAiActor(before);
      if (seat === null) throw new Error('no AI seat');
      if (how === 'timeout') {
        ready.clock.advance(AI_CONFIG.timeoutMs);
        at += AI_CONFIG.timeoutMs;
      } else await flush();
      const [move, built] = expert;
      const moved = after(before, seat, [move], at) as Wall;
      expect(ready.room.match?.state).toEqual(moved);
      expect(ready.notices).toEqual([{ room: ready.room.code, text: NOTICE_FAILED }]);
      ready.clock.advance(AI_CONFIG.wallDelayMs - 1);
      expect(ready.room.match?.state).toEqual(moved);
      ready.clock.advance(1);
      expect(ready.room.match?.state).toEqual(
        after(moved, seat, [built], at + AI_CONFIG.wallDelayMs),
      );
      expect(builtInCalls).toBe(0);
    },
  );

  it('keeps the phase order: one placement, or one move then one wall', () => {
    const at = (...kinds: string[]) => kinds.map((action) => ({ action }));
    expect(inPhaseOrder('setup', at('setup'))).toBe(true);
    expect(inPhaseOrder('setup', at('setup', 'setup'))).toBe(false);
    expect(inPhaseOrder('setup', at('move'))).toBe(false);
    expect(inPhaseOrder('move', at('move', 'wall'))).toBe(true);
    expect(inPhaseOrder('move', at('wall', 'move'))).toBe(false);
    expect(inPhaseOrder('move', at('move'))).toBe(false);
    expect(inPhaseOrder('move', at('move', 'wall', 'wall'))).toBe(false);
    expect(inPhaseOrder('move', [null, 'wall'])).toBe(false);
    expect(inPhaseOrder('wall', at('wall'))).toBe(false);
  });

  const dropCases: [string, (ready: Awaited<ReturnType<typeof moveTable>>) => void][] = [
    [
      'the match ends',
      ({ room, host, matches }) => {
        const guest = room.players.find((player) => player !== host.self);
        if (!guest) throw new Error('no guest');
        matches.leave({ room, self: guest });
        expect(room.stage).toBe('finished');
      },
    ],
    [
      'the match restarts',
      ({ room, host, matches }) => {
        matches.leave({
          room,
          self: room.players.find((player) => player !== host.self) ?? host.self,
        });
        matches.rematch(host);
        matches.start(host, { game: 'boundary' });
        expect(room.match?.id).toBe('match-2');
      },
    ],
    [
      'the room is removed',
      ({ room, matches }) => {
        matches.remove(room.code);
      },
    ],
    [
      'the turn moves on',
      ({ room, seat, matches }) => {
        const { match } = room;
        if (!match) throw new Error('no match');
        match.state = after(stateOf(room), seat, wallGoBuiltInActions(stateOf(room)));
        matches.resume(room);
      },
    ],
  ];

  it.each(dropCases)('drops a held wall when %s (ADMIN-9)', async (_name, change) => {
    const ready = await moveTable((request) => rank({ [plain(request.options)?.id ?? 'nope']: 1 }));
    await ready.release();
    expect(stateOf(ready.room).phase).toBe('wall');
    change(ready);
    const changed = structuredClone(ready.room.match?.state);
    const before = ready.published.length;
    ready.clock.advance(AI_CONFIG.wallDelayMs);
    expect(ready.room.match?.state).toEqual(changed);
    expect(ready.published).toHaveLength(before);
    expect(ready.notices).toEqual([]);
  });

  it('plays the expert wall a step later in a wall step with no held wall, asking nothing (ADMIN-9)', async () => {
    const ready = await moveTable((request) => rank({ [plain(request.options)?.id ?? 'nope']: 1 }));
    const { clock, room, matches, seat, moves, notices } = ready;
    await ready.release();
    // As after a restart between the two steps: the held wall is gone and the restored room is resumed.
    matches.remove(room.code);
    matches.resume(room);
    const moved = structuredClone(stateOf(room));
    expect(moved.phase).toBe('wall');
    clock.advance(AI_CONFIG.wallDelayMs - 1);
    expect(room.match?.state).toEqual(moved);
    clock.advance(1);
    expect(room.match?.state).toEqual(
      after(moved, seat, wallGoBuiltInActions(moved), ready.at + AI_CONFIG.wallDelayMs),
    );
    expect(moves).toHaveLength(1 + asksNow(room));
    expect(
      moves.slice(1).every((turn) => turn.options.every((entry) => entry.text.startsWith('move '))),
    ).toBe(true);
    expect(notices).toEqual([]);
  });

  it('reports a missing key without a client and chooses the highest probability in list order', async () => {
    const asked = {
      model: 'm',
      api: 'decision' as const,
      context: '',
      options: [],
      signal: new AbortController().signal,
    };
    expect(await missingKeyClient.decide(asked)).toEqual({ ok: false, reason: 'no-key' });
    const options = ['a', 'b', 'c'].map((id) => ({ id, text: id, actions: [] }));
    expect(
      bestOption(options, [
        { id: 'c', probability: 0.5 },
        { id: 'b', probability: 0.5 },
      ])?.id,
    ).toBe('b');
    expect(bestOption(options, [{ id: 'z', probability: 1 }])).toBeUndefined();
    expect(bestOption(options, [{ id: 'a', probability: Number.NaN }])).toBeUndefined();
    expect(
      bestOption(options, [
        { id: 'a', probability: 0.1 },
        { id: 'a', probability: 0.8 },
        { id: 'b', probability: 0.7 },
      ])?.id,
    ).toBe('a');
  });
});

// The season 2 Wall Go rules start from their legend entry only (GAMES-23, GAMES-14, T296).
describe('legend entry on the Wall Go engine', () => {
  let wall: AnyEngine;
  beforeAll(async () => {
    wall = await loadEngine('boundary');
  });
  const engines = () =>
    new Map<string, AnyEngine>([
      ['gem-exchange', pileEngine],
      ['boundary', wall],
    ]);
  const variantOf = (room: MatchRoom): unknown =>
    (room.match?.state as { variant?: string }).variant;

  it('starts the classic variant for boundary with three seats and plays the season 3 rules without it', () => {
    const { room, a } = setup(engines());
    a.send({
      type: 'room.start',
      game: 'boundary',
      matchVariant: 'classic',
      entry: 'boundary-classic',
    });
    expect(room.stage).toBe('question');
    expect(room.settings.matchVariant).toBe('classic');
    expect(variantOf(room)).toBe('classic');
    expect(JSON.stringify(a.last())).toContain('"variant":"classic"');

    const plain = setup(engines());
    plain.a.send({ type: 'room.start', game: 'boundary' });
    expect(plain.room.stage).toBe('question');
    expect(variantOf(plain.room)).toBeUndefined();
  });

  it('seats two to four for the legend entry while the season 3 entry stays at three', () => {
    const four = setup(engines());
    four.a.send({ type: 'room.seat', slot: 4, occupied: true });
    expect(four.room.players).toHaveLength(4);
    four.a.send({ type: 'room.start', game: 'boundary' });
    expect(four.room.stage).toBe('lobby');
    expect(four.a.inbox.at(-1)).toMatchObject({ type: 'error', request: 'room.start' });
    four.a.send({
      type: 'room.start',
      game: 'boundary',
      matchVariant: 'classic',
      entry: 'boundary-classic',
    });
    expect(four.room.stage).toBe('question');
    expect(variantOf(four.room)).toBe('classic');

    const two = setup(engines());
    two.a.send({ type: 'room.seat', slot: 3, occupied: false });
    two.a.send({
      type: 'room.start',
      game: 'boundary',
      matchVariant: 'classic',
      entry: 'boundary-classic',
    });
    expect(two.room.stage).toBe('question');
  });

  it('refuses classic for any other game and any other variant name, leaving the room as it was', () => {
    const { room, a } = setup(engines());
    const before = structuredClone(room);
    for (const body of [
      { game: 'gem-exchange', matchVariant: 'classic' },
      { game: 'boundary', matchVariant: 'exile' },
      { game: 'boundary', matchVariant: 'modern', entry: 'boundary-classic' },
    ]) {
      a.send({ type: 'room.start', ...body });
      expect(a.inbox.at(-1)).toMatchObject({ type: 'error', request: 'room.start' });
      expect(room).toEqual(before);
    }
  });

  it('starts classic only from the legend entry: the season 3 entry and a bare variant are refused', () => {
    const { room, a } = setup(engines());
    const before = structuredClone(room);
    for (const body of [
      // the season 3 entry sends no entry id, or its own
      { game: 'boundary', matchVariant: 'classic' },
      { game: 'boundary', matchVariant: 'classic', entry: 'boundary' },
      // the legend entry never starts the season 3 rules
      { game: 'boundary', entry: 'boundary-classic' },
      { game: 'boundary', entry: 'gem-exchange' },
    ]) {
      a.send({ type: 'room.start', ...body });
      expect(a.inbox.at(-1)).toMatchObject({ type: 'error', request: 'room.start' });
      expect(room).toEqual(before);
    }
    a.send({ type: 'room.start', game: 'boundary', entry: 'boundary' });
    expect(room.stage).toBe('question');
    expect(variantOf(room)).toBeUndefined();
    expect(room.settings.entry).toBe('boundary');
  });
});

// 버티는 손 (GAMES-28): the server times every hold and release itself, and a lost connection or a hidden page lets go.
describe('hold-bid on the server', () => {
  interface HoldRoom {
    phase: string;
    turn: number;
    seats: { holding: boolean; budgetMs: number; bot: boolean }[];
    auction: {
      stage: string;
      startedAt: number;
      countEndsAt: number;
      releases: { seat: number; at: number }[];
      plans: ({ holdAt: number; releaseAt: number } | null)[];
    };
    history: { winner: string | null; tenths: number }[];
  }
  let hold: AnyEngine;
  beforeAll(async () => {
    hold = await loadEngine('hold-bid');
  });

  /** A started room: the host is seat 0, the guest seat 1 and a computer seat 2. */
  function begin() {
    const table = setup(new Map<string, AnyEngine>([['hold-bid', hold]]));
    table.a.send({ type: 'room.start', game: 'hold-bid' });
    const state = () => table.room.match?.state as HoldRoom;
    const act = (who: 'a' | 'b', type: 'hold' | 'release') => {
      table[who].send({
        type: 'game.act',
        matchId: 'match-1',
        gameIndex: 0,
        turn: `${state().phase}/0/${String(state().turn)}`,
        action: { type },
      });
    };
    return { ...table, state, act, countEnd: state().auction.countEndsAt };
  }

  it('starts the legend entry through the room with three seats and a 10-minute budget each', () => {
    const { room, state } = begin();
    expect(room.stage).toBe('question');
    expect(state().auction.stage).toBe('gather');
    expect(state().seats.map((seat) => seat.budgetMs)).toEqual([600_000, 600_000, 600_000]);
  });

  it('times a release at the server receipt, whatever the client says', () => {
    const { clock, state, act, a, b, countEnd } = begin();
    act('a', 'hold');
    act('b', 'hold');
    expect(
      state()
        .seats.slice(0, 2)
        .map((seat) => seat.holding),
    ).toEqual([true, true]);
    clock.advance(countEnd - clock.now() + 7_340);
    expect(state().auction.stage).toBe('bid');
    const receipt = clock.now();
    a.send({
      type: 'game.act',
      matchId: 'match-1',
      gameIndex: 0,
      turn: `${state().phase}/0/${String(state().turn)}`,
      // a time the client names is never read: the action carries none and the contract has no field for it
      action: { type: 'release', at: 1 },
    });
    expect(state().auction.releases.find((entry) => entry.seat === 0)).toEqual({
      seat: 0,
      at: receipt,
    });
    expect(b.inbox.some((message) => message.type === 'rejected')).toBe(false);
  });

  it('lets go a seat at the moment its socket closes', () => {
    const { clock, state, act, b, countEnd } = begin();
    act('a', 'hold');
    act('b', 'hold');
    clock.advance(countEnd - clock.now() + 2_000);
    const closedAt = clock.now();
    b.close();
    expect(state().seats[1]?.holding).toBe(false);
    expect(state().auction.releases.find((entry) => entry.seat === 1)).toEqual({
      seat: 1,
      at: closedAt,
    });
  });

  it('lets go a seat at the moment its page is hidden, and ignores a page shown again', () => {
    const { clock, state, act, b, countEnd } = begin();
    act('a', 'hold');
    act('b', 'hold');
    clock.advance(countEnd - clock.now() + 3_000);
    b.send({ type: 'visibility', state: 'visible' });
    expect(state().seats[1]?.holding).toBe(true);
    const hiddenAt = clock.now();
    b.send({ type: 'visibility', state: 'hidden' });
    expect(state().auction.releases.find((entry) => entry.seat === 1)).toEqual({
      seat: 1,
      at: hiddenAt,
    });
    // a second hidden message has nothing left to let go of and changes nothing
    const before = structuredClone(state());
    b.send({ type: 'visibility', state: 'hidden' });
    expect(state()).toEqual(before);
  });

  it('lets go a seat whose page is hidden inside the free window for nothing', () => {
    const { clock, state, act, b, countEnd } = begin();
    act('b', 'hold');
    clock.advance(state().auction.startedAt - clock.now() + 1_000);
    expect(state().auction.stage).toBe('count');
    b.send({ type: 'visibility', state: 'hidden' });
    expect(state().seats[1]?.holding).toBe(false);
    expect(state().auction.releases).toEqual([]);
    expect(state().auction.countEndsAt).toBe(countEnd);
  });

  it('releases a computer seat at the instant its level chose when the auction began', () => {
    const { clock, state, act } = begin();
    const plan = state().auction.plans[2];
    expect(plan).toBeTruthy();
    if (!plan) return;
    // a person holds on, so the computer's release leaves a hand and the auction goes on
    act('a', 'hold');
    clock.advance(plan.releaseAt - 1 - clock.now());
    expect(state().seats[2]?.holding).toBe(true);
    expect(state().auction.releases).toEqual([]);
    clock.advance(1);
    // the room's one timer fired at the chosen instant: the seat let go then, not at a later tick
    expect(state().auction.releases).toEqual([{ seat: 2, at: plan.releaseAt }]);
  });

  it('keeps the auction running for the last hand until it lets go, and charges it its own hold', () => {
    const { clock, state, act, countEnd } = begin();
    const plan = state().auction.plans[2];
    if (!plan) throw new Error('the computer seat passed');
    act('a', 'hold');
    // well after the computer has let go the person is the sole hand, and nothing is decided
    clock.advance(plan.releaseAt + 3_000 - clock.now());
    expect(state().phase).toBe('auction');
    expect(state().auction.stage).toBe('bid');
    expect(state().history).toEqual([]);
    const letGoAt = clock.now();
    act('a', 'release');
    expect(state().phase).toBe('auction');
    clock.advance(200);
    expect(state().phase).toBe('result');
    const tenths = Math.floor((letGoAt - countEnd) / 100);
    expect(state().history).toEqual([{ auction: 1, winner: 'p0', tenths }]);
    expect(state().seats[0]?.budgetMs).toBe(600_000 - tenths * 100);
  });

  it('ignores an absence outside a hold-bid match', () => {
    const { a, b, room } = setup();
    a.send({ type: 'room.start', game: 'gem-exchange' });
    const before = structuredClone(room.match?.state);
    b.send({ type: 'visibility', state: 'hidden' });
    b.close();
    expect(room.match?.state).toEqual(before);
  });
});
