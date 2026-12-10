import type { RoomView, ServerMessage } from '@archive/contracts';
import { type AnyEngine, GAME_IDS, type GameEngine, loadEngine } from '@archive/engine';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { NOTICE_NO_KEY } from '../match/ai-turns.ts';
import { type FakeDecisionClient, fakeDecisionClient } from '../match/decisions.ts';
import { manualTimerClock } from '../match/testing.ts';
import { type Store, memoryStore } from '../rooms/index.ts';
import { sequenceIds } from '../rooms/testing.ts';
import { createAdmin } from '../admin.ts';
import { type ModeRoom, composeServer } from './index.ts';

// A fake engine stands in for the game ports: every seat acts once with `done`, computers act a second
// after the game opens, and seat 0 wins. The room modes are driven through the composed server's hub
// with a manual clock, as `main.ts` composes them.

interface Sim {
  options: unknown;
  bots: boolean[];
  acted: boolean[];
  botAt: number;
  result: { scores: number[]; messages: string[]; pieces: number[] } | null;
}

const BOT_MS = 1_000;

function settled(state: Sim): Sim {
  if (!state.acted.every(Boolean)) return state;
  const n = state.acted.length;
  const scores = state.acted.map((_, seat) => (n - seat) / n);
  return {
    ...state,
    result: {
      scores,
      messages: scores.map((score) => `${String(Math.round(score * 100))}점`),
      pieces: scores.map((_, seat) => (seat === 0 ? 2 : 0)),
    },
  };
}

const next = (state: Sim) => ({
  state,
  deadline:
    state.result || !state.bots.some((bot, seat) => bot && !state.acted[seat]) ? null : state.botAt,
});

const leaves: { seat: number; players: number }[] = [];
let playersNow = () => 0;

/** Steps of the fake engine that throw, as a broken game or a removed score table would (ARCH-8). */
const faults = { act: false, advance: false, view: false };
afterEach(() => {
  Object.assign(faults, { act: false, advance: false, view: false });
  vi.restoreAllMocks();
});
const broken = (step: keyof typeof faults) => {
  if (faults[step]) throw new Error(`fake ${step} fault`);
};

const fake: GameEngine<Sim, { type: string }, object, unknown> = {
  id: 'fake',
  version: 1,
  create(options, _seed, seats, now) {
    const bots = seats.map((seat) => seat.bot);
    return next({
      options,
      bots,
      acted: bots.map(() => false),
      botAt: now + BOT_MS,
      result: null,
    });
  },
  act(state, seat, action) {
    broken('act');
    if (action.type !== 'done' || state.acted[seat]) return { reason: '이미 마쳤어요.' };
    return next(settled({ ...state, acted: state.acted.map((value, i) => value || i === seat) }));
  },
  advance(state, now) {
    broken('advance');
    if (state.result || now < state.botAt) return next(state);
    return next(
      settled({ ...state, acted: state.acted.map((value, i) => value || state.bots[i] === true) }),
    );
  },
  leave(state, seat) {
    leaves.push({ seat, players: playersNow() });
    return next(settled({ ...state, acted: state.acted.map((value, i) => value || i === seat) }));
  },
  view: (state) => {
    broken('view');
    return { phase: state.result ? 'finished' : 'play' };
  },
};

// Wall Go is the one game that takes an AI seat, so its real engine stands where the fake does for the rest.
let wall: AnyEngine;
beforeAll(async () => {
  wall = await loadEngine('boundary');
});
const flush = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

/** Wall Go's turn limit: a person who does nothing is played for after this long (GAMES-14). */
const TURN_LIMIT_MS = 90_000;

const START = 1_800_000_000_000;
const device = (n: number) => `device-${String(n).padStart(10, '0')}`;

function setup(decisions?: FakeDecisionClient, store: Store = memoryStore()) {
  const clock = manualTimerClock(START);
  let seeds = 11;
  let matchIds = 0;
  const server = composeServer({
    clock,
    store,
    ids: sequenceIds(),
    version: 'test',
    ...(decisions && { decisions }),
    engines: new Map<string, AnyEngine>([
      ...GAME_IDS.map((id): [string, AnyEngine] => [id, fake as unknown as AnyEngine]),
      ['boundary', wall],
    ]),
    random: () => seeds++,
    matchId: () => `match-${String(++matchIds)}`,
    admin: { passwordHash: 'scrypt:1024:8:1:AAAA:AAAA', tokenSecret: 'test-secret' },
  });
  const adminToken = (deviceId: string) =>
    createAdmin({
      passwordHash: 'scrypt:1024:8:1:AAAA:AAAA',
      tokenSecret: 'test-secret',
      clock,
    }).tokenFor(deviceId);

  function connect(deviceId: string, resume?: { room: string; token: string }, admin = false) {
    const inbox: ServerMessage[] = [];
    const connection = server.hub.connect({ send: (message) => inbox.push(message) });
    const send = (message: object) => {
      connection.receive(JSON.stringify(message));
    };
    send({
      type: 'hello',
      deviceId,
      version: 'test',
      ...(admin && { admin: adminToken(deviceId) }),
      ...(resume && { resume }),
    });
    const last = (): RoomView | undefined =>
      inbox.flatMap((message) => (message.type === 'view' ? [message.view] : [])).at(-1);
    const error = () => inbox.filter((message) => message.type === 'error').at(-1);
    const close = () => {
      connection.close();
    };
    return { inbox, send, last, error, close };
  }

  function open(body: object, admin = false, hostDevice = device(1)) {
    const host = server.lobby.create({ title: '모드 방', name: '호스트', ...body }, hostDevice);
    const room = host.room as ModeRoom;
    playersNow = () => room.players.length;
    const a = connect(hostDevice, { room: room.code, token: host.token }, admin);
    return {
      room,
      a,
      token: host.token,
      join: (n: number, name: string) => join(room, n, name),
    };
  }

  function join(room: ModeRoom, n: number, name: string) {
    const peer = connect(device(n));
    peer.send({ type: 'room.join', room: room.code, name });
    return peer;
  }

  // The fake state has no phase, round or turn, so the match turn key is the empty one (PLAY-8).
  const act = { gameIndex: 0, turn: '/0/0', action: { type: 'done' } };
  return { clock, server, open, act, connect };
}

describe('practice AI seats (ADMIN-2)', () => {
  it('fills the computer seats of Wall Go with an admin AI choice and refuses it from anyone else or for another game', () => {
    const { room, a } = setup().open({ mode: 'practice' });
    a.send({ type: 'room.start', game: 'boundary', botAi: 'ai-jev' });
    expect(a.error()).toMatchObject({ message: '관리자만 AI를 고를 수 있어요.' });
    expect(room.stage).toBe('lobby');
    expect(room.players).toHaveLength(1);
    expect(room.settings).not.toHaveProperty('botAi');

    // Any other game refuses the choice, names the reason and leaves the practice room as it was.
    const other = setup().open({ mode: 'practice' }, true);
    other.a.send({ type: 'room.start', game: 'gem-exchange', botAi: 'ai-jev' });
    expect(other.a.error()).toMatchObject({
      message: 'AI 좌석은 벽바둑에서만 쓸 수 있어요. 좌석 난이도를 바꿔 주세요.',
    });
    expect(other.room.stage).toBe('lobby');
    expect(other.room.players).toHaveLength(1);
    expect(other.room.settings).not.toHaveProperty('botAi');

    const admin = setup().open({ mode: 'practice' }, true);
    admin.a.send({ type: 'room.start', game: 'boundary', botAi: 'ai-jev' });
    expect(admin.room.stage).toBe('question');
    expect(admin.room.settings.botAi).toBe('ai-jev');
    const expected = [undefined, 'ai-jev', 'ai-jev'];
    expect(admin.room.players.map((player) => player.botAi)).toEqual(expected);
    expect(admin.a.last()?.players.map((player) => player.botAi)).toEqual(expected);
  });

  it('keeps the choice for 한 판 더 and clears it when a start carries none', async () => {
    const { clock, open } = setup();
    const { room, a } = open({ mode: 'practice' }, true);
    // The human seat lets every turn run out; the AI seats fall back to the built-in move at once.
    const playOut = async () => {
      for (let turn = 0; turn < 400 && room.stage === 'question'; turn += 1) {
        await flush();
        clock.advance(TURN_LIMIT_MS);
      }
    };
    a.send({ type: 'room.start', game: 'boundary', botAi: 'ai-pplx' });
    await playOut();
    expect(room.stage).toBe('finished');
    a.send({ type: 'room.replay', difficulty: 'easy' });
    expect(room.stage).toBe('question');
    expect(room.settings.botAi).toBe('ai-pplx');
    expect(room.players[1]?.botAi).toBe('ai-pplx');

    await playOut();
    a.send({ type: 'room.rematch' });
    a.send({ type: 'room.start', game: 'gem-exchange' });
    expect(room.stage).toBe('question');
    expect(room.settings).not.toHaveProperty('botAi');
    expect(room.players.some((player) => player.botAi)).toBe(false);
    // Two whole Wall Go matches whose AI turns fall back to the three-turn `expert` reading: about 2.6 s alone,
    // past the 5 s default when the full workspace suite runs beside it.
  }, 30_000);

  it('restores the legend entry for 한 판 더 in a classic room saved without one (PLAY-9, GAMES-23)', async () => {
    const { clock, open } = setup();
    const { room, a } = open({ mode: 'practice' });
    const playOut = async () => {
      for (let turn = 0; turn < 400 && room.stage === 'question'; turn += 1) {
        await flush();
        clock.advance(TURN_LIMIT_MS);
      }
    };
    a.send({
      type: 'room.start',
      game: 'boundary',
      matchVariant: 'classic',
      entry: 'boundary-classic',
    });
    expect(room.stage).toBe('question');
    expect(room.settings.entry).toBe('boundary-classic');
    await playOut();
    expect(room.stage).toBe('finished');
    // A room started before T309 kept only the game and variant.
    delete room.settings.entry;
    a.send({ type: 'room.replay', difficulty: 'normal' });
    expect(a.error()).toBeUndefined();
    expect(room.stage).toBe('question');
    expect(room.settings).toMatchObject({ matchVariant: 'classic', entry: 'boundary-classic' });
  }, 30_000);

  it('seats each computer with its own choice from bots, in the order of their names (GAMES-11)', async () => {
    const { clock, open } = setup();
    const { room, a } = open({ mode: 'practice' }, true);
    a.send({ type: 'room.start', game: 'boundary', bots: ['ai-jev', 'hard'] });
    expect(room.stage).toBe('question');
    expect(room.players.map((player) => player.name)).toEqual(['호스트', '컴퓨터 1', '컴퓨터 2']);
    expect(room.players.map((player) => player.botAi)).toEqual([undefined, 'ai-jev', undefined]);
    expect(room.players.map((player) => player.botDifficulty)).toEqual([
      undefined,
      undefined,
      'hard',
    ]);
    expect(room.settings.botSeats).toEqual(['ai-jev', 'hard']);
    expect(a.last()?.settings.botSeats).toEqual(['ai-jev', 'hard']);

    // 한 판 더 seats the same choices, AI included.
    const playOut = async () => {
      for (let turn = 0; turn < 400 && room.stage === 'question'; turn += 1) {
        await flush();
        clock.advance(TURN_LIMIT_MS);
      }
    };
    await playOut();
    expect(room.stage).toBe('finished');
    a.send({ type: 'room.replay', difficulty: 'easy' });
    expect(room.stage).toBe('question');
    expect(room.players.map((player) => player.botAi)).toEqual([undefined, 'ai-jev', undefined]);
    expect(room.players.map((player) => player.botDifficulty)).toEqual([
      undefined,
      undefined,
      'hard',
    ]);
    expect(room.settings.botSeats).toEqual(['ai-jev', 'hard']);

    // A start without bots clears the list; a shorter list leaves the rest on the room level.
    await playOut();
    a.send({ type: 'room.rematch' });
    a.send({ type: 'room.start', game: 'boundary', bots: ['beginner'] });
    expect(room.players.map((player) => player.botDifficulty)).toEqual([
      undefined,
      'beginner',
      undefined,
    ]);
    expect(room.settings.botSeats).toEqual(['beginner']);
    await playOut();
    a.send({ type: 'room.rematch' });
    a.send({ type: 'room.start', game: 'boundary', botDifficulty: 'easy' });
    expect(room.settings).not.toHaveProperty('botSeats');
    expect(room.settings.botDifficulty).toBe('easy');
    expect(room.players.map((player) => player.botDifficulty)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    // Three whole Wall Go matches with an AI seat on the three-turn `expert` fallback: past the 5 s default
    // when the full workspace suite runs beside it.
  }, 30_000);

  it('refuses an AI value in bots from a non-admin or for another game and leaves the lobby as it was', () => {
    const plain = setup().open({ mode: 'practice' });
    plain.a.send({ type: 'room.start', game: 'boundary', bots: ['ai-jev', 'hard'] });
    expect(plain.a.error()).toMatchObject({ message: '관리자만 AI를 고를 수 있어요.' });
    expect(plain.room.stage).toBe('lobby');
    expect(plain.room.players).toHaveLength(1);
    expect(plain.room.settings).not.toHaveProperty('botSeats');

    const other = setup().open({ mode: 'practice' }, true);
    other.a.send({ type: 'room.start', game: 'gem-exchange', bots: ['hard', 'ai-pplx'] });
    expect(other.a.error()).toMatchObject({
      message: 'AI 좌석은 벽바둑에서만 쓸 수 있어요. 좌석 난이도를 바꿔 주세요.',
    });
    expect(other.room.stage).toBe('lobby');
    expect(other.room.players).toHaveLength(1);
    expect(other.room.settings).not.toHaveProperty('botSeats');
  });

  it('tells the admins of the room, and only them, when an AI turn falls back (ADMIN-4)', async () => {
    const { clock, open } = setup();
    const { room, a, join } = open({}, true);
    const guest = join(2, '손님');
    a.send({ type: 'room.seat', slot: 3, occupied: true });
    a.send({ type: 'room.botLevel', slot: 3, difficulty: 'ai-jev' });
    a.send({ type: 'room.start', game: 'boundary' });
    expect(room.stage).toBe('question');
    const noticed = () => a.inbox.filter((message) => message.type === 'notice');
    // The people take their turns by letting them run out until an AI seat's turn opens.
    for (let turn = 0; turn < 8 && noticed().length === 0; turn += 1) {
      await flush();
      if (noticed().length === 0) clock.advance(TURN_LIMIT_MS);
    }
    expect(noticed()[0]).toEqual({ type: 'notice', text: NOTICE_NO_KEY });
    expect(guest.inbox.some((message) => message.type === 'notice')).toBe(false);
  });
});

describe('practice observe mode (ADMIN-7)', () => {
  const observeStart = { type: 'room.start', game: 'boundary', observe: true };

  it('seats computers only for the match and keeps the admin in the room as a spectator', () => {
    const { room, a } = setup().open({ mode: 'practice' }, true);
    a.send({ ...observeStart, bots: ['ai-jev', 'ai-pplx', 'ai-liquid'] });
    expect(room.stage).toBe('question');
    expect(room.players.map((player) => player.name)).toEqual([
      '호스트',
      '컴퓨터 1',
      '컴퓨터 2',
      '컴퓨터 3',
    ]);
    expect(room.players.map((player) => player.botAi)).toEqual([
      undefined,
      'ai-jev',
      'ai-pplx',
      'ai-liquid',
    ]);
    const admin = room.players[0];
    expect(room.match?.cast).toEqual(room.players.slice(1).map((player) => player.id));
    expect(room.match?.cast).not.toContain(admin?.id);
    expect(room.settings.observe).toBe(true);
    expect(a.last()?.settings.observe).toBe(true);
    expect(a.last()?.players.find((player) => player.id === admin?.id)?.playing).toBe(false);
    expect(a.last()?.playing).toBe(false);
  });

  it('seats each computer at its level and follows the room level without bots', () => {
    const levels = setup().open({ mode: 'practice' }, true);
    levels.a.send({ ...observeStart, bots: ['beginner', 'hard', 'expert'] });
    expect(levels.room.players.map((player) => player.botDifficulty)).toEqual([
      undefined,
      'beginner',
      'hard',
      'expert',
    ]);
    const plain = setup().open({ mode: 'practice' }, true);
    plain.a.send({ ...observeStart, botDifficulty: 'easy' });
    expect(plain.room.players).toHaveLength(4);
    expect(plain.room.match?.cast).toHaveLength(3);
    expect(plain.room.settings.botDifficulty).toBe('easy');
    expect(plain.room.players.every((player) => player.botDifficulty === undefined)).toBe(true);
  });

  it('refuses a non-admin and a game without a computer seat and leaves the lobby as it was', () => {
    const plain = setup().open({ mode: 'practice' });
    plain.a.send({ ...observeStart, bots: ['hard'] });
    expect(plain.a.error()).toMatchObject({ message: '관리자만 관전할 수 있어요.' });
    const solo = setup().open({ mode: 'practice' }, true);
    solo.a.send({ type: 'room.start', game: 'cube-count', observe: true, bots: ['hard'] });
    expect(solo.a.error()).toMatchObject({ message: '컴퓨터와 하는 게임만 관전할 수 있어요.' });
    const other = setup().open({ mode: 'practice' }, true);
    other.a.send({ type: 'room.start', game: 'gem-exchange', observe: true, bots: ['ai-jev'] });
    expect(other.a.error()).toMatchObject({
      message: 'AI 좌석은 벽바둑에서만 쓸 수 있어요. 좌석 난이도를 바꿔 주세요.',
    });
    for (const { room } of [plain, solo, other]) {
      expect(room.stage).toBe('lobby');
      expect(room.players).toHaveLength(1);
      expect(room.settings).not.toHaveProperty('observe');
      expect(room.settings).not.toHaveProperty('botSeats');
    }
  });

  it('keeps observe for 한 판 더 and the picker, and a later start without it seats the admin', async () => {
    const { clock, open } = setup();
    const { room, a } = open({ mode: 'practice' }, true);
    a.send({ ...observeStart, bots: ['ai-jev', 'hard', 'easy'] });
    for (let turn = 0; turn < 400 && room.stage === 'question'; turn += 1) {
      await flush();
      clock.advance(TURN_LIMIT_MS);
    }
    expect(room.stage).toBe('finished');
    const admin = room.players[0];
    expect(admin?.gameScores).toEqual([]);
    expect(admin?.score).toBe(0);
    a.send({ type: 'room.replay', difficulty: 'easy' });
    expect(room.stage).toBe('question');
    expect(room.match?.cast).not.toContain(admin?.id);
    expect(room.match?.cast).toHaveLength(3);
    expect(room.players.map((player) => player.botAi)).toEqual([
      undefined,
      'ai-jev',
      undefined,
      undefined,
    ]);
    expect(room.settings.observe).toBe(true);

    for (let turn = 0; turn < 400 && room.stage === 'question'; turn += 1) {
      await flush();
      clock.advance(TURN_LIMIT_MS);
    }
    a.send({ type: 'room.replay', difficulty: 'easy' });
    expect(room.stage).toBe('question');
    for (let turn = 0; turn < 400 && room.stage === 'question'; turn += 1) {
      await flush();
      clock.advance(TURN_LIMIT_MS);
    }
    a.send({ type: 'room.rematch' });
    expect(room.settings.observe).toBe(true);
    expect(room.players).toHaveLength(1);
    a.send({ type: 'room.start', game: 'boundary' });
    expect(room.settings).not.toHaveProperty('observe');
    expect(room.players).toHaveLength(3);
    expect(room.match?.cast).toContain(room.players[0]?.id);
    // Three whole Wall Go matches of computer turns: about 3 s alone, past the 5 s default
    // when the full workspace suite runs beside it.
  }, 30_000);

  it('closes the room when the admin leaves and runs no more computer or AI turns', async () => {
    const decisions = fakeDecisionClient(() => ({ ok: false, reason: 'failed' }));
    const { clock, open, server } = setup(decisions);
    const { room, a } = open({ mode: 'practice' }, true);
    a.send({ ...observeStart, bots: ['ai-jev', 'ai-pplx', 'ai-liquid'] });
    expect(room.stage).toBe('question');
    // The first AI turn has asked for its decision before the admin leaves.
    await flush();
    const asked = decisions.requests.length;
    const state = room.match?.state;
    a.send({ type: 'room.leave' });
    expect(server.store.get(room.code)).toBeUndefined();
    for (let turn = 0; turn < 20; turn += 1) {
      await flush();
      clock.advance(TURN_LIMIT_MS);
    }
    expect(decisions.requests).toHaveLength(asked);
    expect(room.match?.state).toBe(state);
    expect(clock.pending()).toBe(0);
  });
});

describe('practice room', () => {
  it('seats practice computers, offers 한 판 더 at a chosen difficulty and clears them for the picker', () => {
    const { clock, open, act } = setup();
    const { room, a } = open({ mode: 'practice', startingPieces: 1 });
    a.send({ type: 'room.start', game: 'gem-exchange', difficulty: 'easy', botDifficulty: 'hard' });
    expect(room.stage).toBe('question');
    // The legacy practice seats: up to four at a table, computers beside the one person.
    expect(room.players.map((player) => player.name)).toEqual([
      '호스트',
      '컴퓨터 1',
      '컴퓨터 2',
      '컴퓨터 3',
    ]);
    expect(room.settings.botDifficulty).toBe('hard');
    expect(room.match?.difficulty).toBe('1');

    a.send({ type: 'game.act', ...act });
    clock.advance(1_000);
    expect(room.stage).toBe('finished');
    expect(a.last()?.players[0]).toMatchObject({ pieces: 3, piecesEarned: 2 });

    // 한 판 더 starts the same game at once at the chosen level, with fresh scores and starting pieces.
    a.send({ type: 'room.replay', difficulty: 'hard' });
    expect(room.stage).toBe('question');
    expect(room.match).toMatchObject({ id: 'match-2', gameId: 'gem-exchange', difficulty: '5' });
    expect(room.settings.botDifficulty).toBe('hard');
    expect(room.players).toHaveLength(4);
    expect(a.last()?.players.map((player) => [player.score, player.pieces])).toEqual([
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ]);

    // 다른 게임 연습하기: the picker again, without the computers.
    a.send({ type: 'game.act', ...act });
    clock.advance(1_000);
    a.send({ type: 'room.rematch' });
    expect(room.stage).toBe('lobby');
    expect(room.players.map((player) => player.name)).toEqual(['호스트']);
    expect(room.practiceBots).toBeUndefined();
  });

  it('seats nobody for a game played alone and leaves the lobby as it was when a start is refused', () => {
    const { open } = setup();
    const { room, a } = open({ mode: 'practice' });
    a.send({ type: 'room.start', game: 'cube-count' });
    expect(room.players).toHaveLength(1);
    expect(room.stage).toBe('question');

    const second = open({ mode: 'practice' });
    second.a.send({ type: 'room.start', game: 'no-such-game' });
    expect(second.a.error()).toMatchObject({ type: 'error', message: '게임을 하나 골라 주세요.' });
    expect(second.room.players).toHaveLength(1);
    expect(second.room.practiceBots).toBeUndefined();
  });

  it('refuses 한 판 더 outside practice and before the result', () => {
    const { open } = setup();
    const { a } = open({ mode: 'casual' });
    a.send({ type: 'room.replay', difficulty: 'hard' });
    expect(a.error()).toMatchObject({ message: '연습 방에서만 한 판 더를 할 수 있어요.' });
    const practice = open({ mode: 'practice' });
    practice.a.send({ type: 'room.replay', difficulty: 'hard' });
    expect(practice.a.error()).toMatchObject({
      message: '게임을 끝낸 후 다시 시작할 수 있습니다.',
    });
  });
});

describe('casual room', () => {
  it('keeps the lobby, the earned pieces and the cumulative score after a result', () => {
    const { clock, open, act } = setup();
    const { room, a, join } = open({ mode: 'casual', startingPieces: 1 });
    const b = join(2, '손님');
    a.send({ type: 'room.start', game: 'gem-exchange' });
    a.send({ type: 'game.act', ...act });
    b.send({ type: 'game.act', ...act });
    clock.advance(0);
    expect(room.stage).toBe('finished');
    a.send({ type: 'room.rematch' });
    expect(room.stage).toBe('lobby');
    expect(room.players.map((player) => [player.name, player.pieces])).toEqual([
      ['호스트', 3],
      ['손님', 1],
    ]);
    expect(b.last()?.mode).toBe('casual');
  });

  it('reserves a piece only for a preset series, on the game it applies to', () => {
    const { open } = setup();
    const { room, a } = open({ games: ['cube-count', 'gem-exchange'], startingPieces: 1 });
    a.send({ type: 'room.pieces', gameIndex: 0, use: true });
    expect(room.players[0]?.pieceReserved).toBe(true);
    expect(a.last()?.pieceTarget).toBe(0);
    a.send({ type: 'room.pieces', gameIndex: 1, use: true });
    expect(a.error()).toMatchObject({ message: '지금은 피스 사용을 예약할 수 없어요.' });

    const lobby = open({ mode: 'casual', startingPieces: 1 });
    lobby.a.send({ type: 'room.pieces', gameIndex: 0, use: true });
    expect(lobby.a.error()).toMatchObject({ message: '지금은 피스 사용을 예약할 수 없어요.' });
  });
});

/** The engine options of the room's running game, which the fake keeps in its state. */
const optionsOf = (room: ModeRoom) => (room.match?.state as Sim | undefined)?.options;

describe('game steps (GAMES-21)', () => {
  it.each([
    ['1', '1'],
    ['5', '5'],
    ['easy', '1'],
    ['normal', '3'],
    ['hard', '5'],
    [undefined, '3'],
  ])('starts a lobby game asked at %s on step %s, and shows only the step', (asked, step) => {
    const { open } = setup();
    const { room, a, join } = open({ mode: 'casual' });
    join(2, '손님');
    a.send({ type: 'room.start', game: 'gem-exchange', ...(asked && { difficulty: asked }) });
    expect(room.stage).toBe('question');
    expect(room.match?.difficulty).toBe(step);
    expect(a.last()?.gameDifficulty).toBe(step);
    expect(optionsOf(room)).toMatchObject({ difficulty: step });
  });

  it('refuses a level that is neither a step nor an older name, and 한 판 더 takes an older name', () => {
    const { clock, open, act } = setup();
    const { room, a } = open({ mode: 'practice' });
    a.send({ type: 'room.start', game: 'gem-exchange', difficulty: '6' });
    expect(a.inbox.at(-1)).toMatchObject({ type: 'error' });
    expect(room.stage).toBe('lobby');
    a.send({ type: 'room.start', game: 'gem-exchange', difficulty: '2' });
    a.send({ type: 'game.act', ...act });
    clock.advance(1_000);
    expect(room.stage).toBe('finished');
    a.send({ type: 'room.replay', difficulty: 'normal' });
    expect(room.match?.difficulty).toBe('3');
    expect(a.last()?.gameDifficulty).toBe('3');
  });

  it("draws a random level from all five steps and gives the older series that step's bots", () => {
    const { open } = setup();
    const drawn = new Map<string, unknown>();
    for (let index = 0; index < 5; index += 1) {
      const { room, a, join } = open({ games: ['gem-exchange'], difficulty: 'random' });
      join(2, '손님');
      a.send({ type: 'room.start' });
      drawn.set(
        room.match?.difficulty ?? '',
        (optionsOf(room) as { botDifficulty: string }).botDifficulty,
      );
    }
    expect([...drawn.keys()].sort()).toEqual(['1', '2', '3', '4', '5']);
    expect([...drawn.entries()].sort()).toEqual([
      ['1', 'easy'],
      ['2', 'easy'],
      ['3', 'normal'],
      ['4', 'hard'],
      ['5', 'hard'],
    ]);
  });

  it('gives an older series that names easy easy bots unless it sets a bot default', () => {
    const { open } = setup();
    const named = open({ games: ['gem-exchange'], difficulty: 'easy' });
    named.join(2, '손님');
    named.a.send({ type: 'room.start' });
    expect(optionsOf(named.room)).toMatchObject({ difficulty: '1', botDifficulty: 'easy' });
    const set = open({ games: ['gem-exchange'], difficulty: 'easy', botDifficulty: 'expert' });
    set.join(2, '손님');
    set.a.send({ type: 'room.start' });
    expect(optionsOf(set.room)).toMatchObject({ difficulty: '1', botDifficulty: 'expert' });
  });
});

describe('tournament room', () => {
  it('plays a two-player field to its best-of-three final and returns to the lobby', () => {
    const { clock, open, act } = setup();
    const { room, a, join } = open({ mode: 'tournament', startingPieces: 2 });
    const b = join(2, '손님');
    b.send({ type: 'room.start' });
    expect(b.error()).toMatchObject({ message: '방장만 진행할 수 있어요.' });

    a.send({ type: 'room.start' });
    expect(room.stage).toBe('interlude');
    expect(a.last()?.tournament).toMatchObject({
      phase: 'final',
      stage: { kind: 'final', gameId: 'card-program' },
      canTryTrial: false,
    });

    for (let round = 0; round < 2; round += 1) {
      a.send({ type: 'room.tournament', step: { kind: 'begin' } });
      expect(room.stage).toBe('question');
      expect(room.match?.gameId).toBe(round === 0 ? 'card-program' : 'color-path');
      a.send({ type: 'game.act', ...act });
      b.send({ type: 'game.act', ...act });
      expect(room.stage).toBe('finished');
      b.send({ type: 'room.tournament', step: { kind: 'settle' } });
      expect(b.error()).toMatchObject({ message: '방장만 진행할 수 있어요.' });
      a.send({ type: 'room.tournament', step: { kind: 'settle' } });
    }
    const [host] = room.players;
    expect(room.stage).toBe('interlude');
    expect(a.last()?.tournament).toMatchObject({ champion: host?.id, phase: 'done' });
    expect(a.last()?.tournament?.lastResult).toMatchObject({ kind: 'final', simulated: false });
    expect(clock.pending()).toBe(0);

    a.send({ type: 'room.rematch' });
    expect(room.stage).toBe('lobby');
    expect(room.tournament).toBeUndefined();
    expect(room.players.map((player) => player.pieces)).toEqual([2, 2]);
  });

  it('seats only a stage’s players at its table and plays a table of computers out at once', () => {
    const { clock, open, act } = setup();
    const { room, a } = open({ mode: 'tournament' });
    for (const slot of [2, 3, 4, 5]) a.send({ type: 'room.seat', slot, occupied: true });
    expect(room.players).toHaveLength(5);
    a.send({ type: 'room.start' });
    expect(a.last()?.tournament?.stage).toMatchObject({ kind: 'main', gameId: 'branch-choice' });

    a.send({ type: 'room.tournament', step: { kind: 'begin' } });
    a.send({ type: 'game.act', ...act });
    clock.advance(BOT_MS);
    expect(room.stage).toBe('finished');
    a.send({ type: 'room.tournament', step: { kind: 'settle' } });
    expect(room.stage).toBe('interlude');
    const view = a.last()?.tournament;
    expect(view?.log.length).toBeGreaterThan(0);

    // Settle whatever the tournament asks next until the host holds the token or a stage opens.
    let guard = 0;
    let played = 0;
    while (room.tournament?.phase !== 'done' && guard++ < 40) {
      const game = room.tournament;
      if (!game) break;
      if (game.token) {
        const holder = room.players.find((player) => player.id === game.token?.holder);
        if (holder === room.players[0]) {
          a.send({
            type: 'room.tournament',
            step: {
              kind: 'token',
              target: game.token.required ? (game.token.candidates[0] ?? null) : null,
            },
          });
        } else clock.advance(60_000);
        continue;
      }
      if (!game.stage) break;
      const table = room.players.filter((player) => game.stage?.participants.includes(player.id));
      const allBots = table.every((player) => player.bot);
      a.send({ type: 'room.tournament', step: { kind: 'begin' } });
      if (allBots) {
        // A table with no person is settled the moment it starts.
        expect(room.stage).toBe('interlude');
        expect(a.last()?.tournament?.lastResult).toMatchObject({ simulated: true });
        expect(clock.pending()).toBeLessThanOrEqual(1);
        played += 1;
        continue;
      }
      expect(room.stage).toBe('question');
      expect(room.match?.cast.sort()).toEqual(table.map((player) => player.id).sort());
      if (table.includes(room.players[0] as never)) a.send({ type: 'game.act', ...act });
      clock.advance(BOT_MS);
      expect(room.stage).toBe('finished');
      a.send({ type: 'room.tournament', step: { kind: 'settle' } });
    }
    expect(played).toBeGreaterThan(0);
    expect(room.tournament?.phase).toBe('done');
    expect(room.tournament?.champion).not.toBeNull();
  });

  it('drops a player who leaves between matches and keeps one who leaves a match in play until it settles', () => {
    const { open, act } = setup();
    const { room, a, join } = open({ mode: 'tournament' });
    const b = join(2, '손님');
    const c = join(3, '셋째');
    a.send({ type: 'room.start' });
    const field = () => {
      const game = room.tournament;
      return game
        ? [...game.alive, ...game.living, ...game.prison, ...game.exile, ...game.finalists]
        : [];
    };
    expect(field()).toHaveLength(3);
    c.send({ type: 'room.leave' });
    expect(field()).toHaveLength(2);
    expect(room.stage).toBe('interlude');

    a.send({ type: 'room.tournament', step: { kind: 'begin' } });
    a.send({ type: 'game.act', ...act });
    b.send({ type: 'room.leave' });
    // The leaver's seat settled in the engine, and the tournament drops them once the match is settled.
    expect(room.stage).toBe('finished');
    expect(room.tournamentLeft).toHaveLength(1);
    a.send({ type: 'room.tournament', step: { kind: 'settle' } });
    expect(room.tournamentLeft).toEqual([]);
  });
});

describe('the composed server', () => {
  it('calls the match runtime for a leaving seat before the lobby removes it and clears a closed room’s timer', () => {
    const { clock, server, open } = setup();
    leaves.length = 0;
    const { room, a, join } = open({ mode: 'casual' });
    const b = join(2, '손님');
    a.send({ type: 'room.start', game: 'gem-exchange' });
    expect(server.timers.size()).toBe(0);
    clock.advance(0);
    b.send({ type: 'room.leave' });
    expect(leaves).toEqual([{ seat: 1, players: 2 }]);
    expect(room.players).toHaveLength(1);
    expect(room.stage).toBe('question');

    a.send({ type: 'room.leave' });
    expect(server.store.get(room.code)).toBeUndefined();
    expect(clock.pending()).toBe(0);
  });

  it('stops a closed room’s timer and settles nothing (ADMIN-6)', () => {
    const { clock, server, open } = setup();
    const { room, a, join } = open({ mode: 'casual' }, true);
    const b = join(2, '손님');
    a.send({ type: 'room.seat', slot: 3, occupied: true });
    a.send({ type: 'room.start', game: 'gem-exchange' });
    expect(server.timers.dueAt(room.code)).toBe(START + BOT_MS);
    const heard = b.inbox.length;

    a.send({ type: 'admin.closeRoom', room: room.code });
    expect(b.inbox.slice(heard)).toEqual([{ type: 'closed', room: room.code }]);
    expect(server.store.get(room.code)).toBeUndefined();
    expect(server.timers.dueAt(room.code)).toBeNull();
    expect(clock.pending()).toBe(0);

    clock.advance(BOT_MS * 10);
    expect(b.inbox.slice(heard)).toEqual([{ type: 'closed', room: room.code }]);
    expect(server.store.get(room.code)).toBeUndefined();
    expect(room.stage).toBe('question');
  });

  it('closes a room whose timer step fails, alone, and everyone in it hears why (ARCH-8)', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { clock, server, open } = setup();
    const broke = open({ mode: 'casual' });
    const guest = broke.join(2, '손님');
    broke.a.send({ type: 'room.seat', slot: 3, occupied: true });
    broke.a.send({ type: 'room.start', game: 'gem-exchange' });
    clock.advance(BOT_MS / 2);
    const other = open({ mode: 'casual' }, false, device(5));
    other.a.send({ type: 'room.seat', slot: 2, occupied: true });
    other.a.send({ type: 'room.start', game: 'gem-exchange' });
    const heard = guest.inbox.length;

    faults.advance = true;
    clock.advance(BOT_MS / 2);
    const closed = { type: 'closed', room: broke.room.code, reason: 'fault' };
    expect(guest.inbox.slice(heard)).toEqual([closed]);
    expect(broke.a.inbox.at(-1)).toEqual(closed);
    expect(server.store.get(broke.room.code)).toBeUndefined();
    expect(server.timers.dueAt(broke.room.code)).toBeNull();
    expect(errors).toHaveBeenCalledWith(
      'room failed',
      { room: broke.room.code },
      expect.any(Error),
    );

    // The other room's own step comes later and plays on: its computer acts.
    faults.advance = false;
    clock.advance(BOT_MS / 2);
    expect(server.store.get(other.room.code)?.stage).toBe('question');
    expect((other.room.match?.state as Sim | undefined)?.acted).toEqual([false, true]);
    expect(other.a.inbox.at(-1)?.type).toBe('view');
  });

  it('closes a room whose view cannot be built, after a move or on a resume (ARCH-8)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { server, open, act, connect } = setup();
    const first = open({ mode: 'casual' });
    const guest = first.join(2, '손님');
    first.a.send({ type: 'room.start', game: 'gem-exchange' });
    faults.view = true;
    first.a.send({ type: 'game.act', ...act });
    const closed = { type: 'closed', room: first.room.code, reason: 'fault' };
    expect(first.a.inbox.at(-1)).toEqual(closed);
    expect(guest.inbox.at(-1)).toEqual(closed);
    expect(server.store.get(first.room.code)).toBeUndefined();

    faults.view = false;
    const second = open({ mode: 'casual' }, false, device(5));
    second.join(6, '손님');
    second.a.send({ type: 'room.start', game: 'gem-exchange' });
    second.a.close();
    faults.view = true;
    const back = connect(device(5), { room: second.room.code, token: second.token });
    expect(back.inbox.map((message) => message.type)).toEqual(['welcome', 'closed']);
    expect(server.store.get(second.room.code)).toBeUndefined();
  });

  it('refuses a move that fails outside the rules and keeps a room it can still show (ARCH-8)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { open, act } = setup();
    const { room, a, join } = open({ mode: 'casual' });
    const b = join(2, '손님');
    a.send({ type: 'room.start', game: 'gem-exchange' });
    faults.act = true;
    const heard = b.inbox.length;
    a.send({ type: 'game.act', ...act });
    expect(a.error()).toMatchObject({ request: 'game.act' });
    expect(b.inbox.slice(heard).map((message) => message.type)).toEqual(['view']);
    expect(room.stage).toBe('question');
    faults.act = false;
    a.send({ type: 'game.act', ...act });
    b.send({ type: 'game.act', ...act });
    expect(room.stage).toBe('finished');
  });

  it('boots past a stored room that cannot resume and keeps every other room running (ARCH-8, ARCH-9)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = memoryStore();
    const before = setup(undefined, store);
    const lost = before.open({ mode: 'casual' });
    lost.a.send({ type: 'room.seat', slot: 2, occupied: true });
    lost.a.send({ type: 'room.start', game: 'gem-exchange' });
    const kept = before.open({ mode: 'casual' }, false, device(5));
    kept.a.send({ type: 'room.seat', slot: 2, occupied: true });
    kept.a.send({ type: 'room.start', game: 'gem-exchange' });
    // A game whose engine, or whose score edition, the new build no longer has.
    if (lost.room.match) lost.room.match.gameId = 'removed-game';
    store.set(lost.room);

    const after = setup(undefined, store);
    expect(after.server.store.get(lost.room.code)).toBeUndefined();
    expect(after.server.timers.dueAt(kept.room.code)).toBe(START + BOT_MS);
    after.clock.advance(BOT_MS);
    const restored = after.server.store.get(kept.room.code) as ModeRoom | undefined;
    expect((restored?.match?.state as Sim | undefined)?.acted).toEqual([false, true]);
  });

  it('plays a match end to end through the composed hub with the room timer', () => {
    const { clock, server, open, act } = setup();
    const { room, a, join } = open({ mode: 'casual' });
    const b = join(2, '손님');
    a.send({ type: 'room.seat', slot: 3, occupied: true });
    a.send({ type: 'room.start', game: 'gem-exchange' });
    expect(server.timers.dueAt(room.code)).toBe(START + BOT_MS);
    a.send({ type: 'game.act', ...act });
    b.send({ type: 'game.act', ...act });
    expect(room.stage).toBe('question');
    clock.advance(BOT_MS);
    expect(room.stage).toBe('finished');
    expect(b.last()).toMatchObject({ stage: 'finished', matchId: 'match-1' });
    expect(clock.pending()).toBe(0);
  });
});
