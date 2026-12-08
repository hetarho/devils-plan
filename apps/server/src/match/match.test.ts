import { AI_BOTS, type ServerMessage, roomViewSchema } from '@archive/contracts';
import {
  type AnyEngine,
  type GameEngine,
  isRejection,
  loadEngine,
  wallGoAiActor,
  wallGoAiOptions,
  wallGoBuiltInActions,
} from '@archive/engine';
import { beforeAll, describe, expect, it } from 'vitest';
import { createLobby, memoryStore } from '../rooms/index.ts';
import { sequenceIds } from '../rooms/testing.ts';
import { createHub } from '../ws/index.ts';
import { AI_CONFIG, NOTICE_FAILED, NOTICE_NO_KEY, WALL_GO_RULES, bestOption } from './ai-turns.ts';
import {
  type DecisionClient,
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

function setup(engines?: ReadonlyMap<string, AnyEngine>, decisions?: DecisionClient) {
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
  return { clock, timers, store, lobby, matches, room, host, a, b, published, notices };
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
    const { room, matches, host, a } = setup(new Map([['cube-count', cube]]));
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
  function table(decisions: DecisionClient, seats = 2) {
    const engines = new Map<string, AnyEngine>([
      ['gem-exchange', pileEngine],
      ['boundary', wall],
    ]);
    const ready = setup(engines, decisions);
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
    const client = fakeDecisionClient(() => {
      asked += 1;
      // An id outside the list never wins, however likely the client calls it.
      return asked === 1 ? rank({ '3': 0.2, '17': 0.9, nope: 1 }) : never();
    });
    const { room, a } = table(client);
    a.send({ type: 'room.start', game: 'boundary' });
    const first = structuredClone(stateOf(room));
    const seat = wallGoAiActor(first);
    if (seat === null) throw new Error('the first turn is not an AI turn');
    const options = wallGoAiOptions(first);
    const chosen = options[17];
    if (!chosen) throw new Error('no option 17');

    await flush();
    expect(room.match?.state).toEqual(after(first, seat, chosen.actions));

    // The request carries the seat's own view, the rules and the options, and nothing else.
    const [request] = client.requests;
    const player = room.players[seat];
    expect(request?.model).toBe(AI_BOTS.find((bot) => bot.id === player?.botAi)?.model);
    expect(request?.options).toEqual(options.map(({ id, text }) => ({ id, text })));
    expect(request?.context).toBe(
      `${WALL_GO_RULES}\n\nIt is your turn; \`activeId\` in your view is your seat id.\nYour view: ${JSON.stringify(wall.view(first, seat))}`,
    );
    for (const entry of room.players) {
      expect(request?.context).not.toContain(entry.token ?? '\u0000');
      expect(request?.context).not.toContain(entry.deviceId ?? '\u0000');
    }
    // The next seat's turn opened one request, and only one.
    expect(client.requests).toHaveLength(2);
  });

  it('finishes an all-AI table that mixes the three models with a valid result', async () => {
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

    expect(room.stage).toBe('finished');
    const scores = room.match?.result?.scores ?? [];
    expect(scores).toHaveLength(3);
    expect(scores.every((score) => score >= 0 && score <= 1)).toBe(true);
    expect(new Set(client.requests.map((request) => request.model))).toEqual(
      new Set(AI_BOTS.map((bot) => bot.model)),
    );
    // A turn offered each move with its wall, and the whole turn was played from one answer.
    expect(texts.some((text) => /^move .*, wall /.test(text))).toBe(true);
    expect(clock.pending()).toBe(0);
  });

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
    answers[1]?.resolve(rank({ '0': 1 }));
    await flush();
    expect(room.match?.state).not.toEqual(second);
    expect(notices).toEqual([]);
  });

  it('reports a missing key without a client and chooses the highest probability in list order', async () => {
    const asked = { model: 'm', context: '', options: [], signal: new AbortController().signal };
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
