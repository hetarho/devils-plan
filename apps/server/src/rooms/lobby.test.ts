import { readFileSync } from 'node:fs';
import { createRoomResponseSchema, roomListSchema, roomViewSchema } from '@archive/contracts';
import { describe, expect, it } from 'vitest';
import { RoomError } from './errors.ts';
import { ROOM_LIMITS } from './limits.ts';
import { createLobby } from './lobby.ts';
import { memoryStore } from './ports.ts';
import { manualClock, sequenceIds } from './testing.ts';

const T0 = 1796634000000;
const PHONE = 'device-phone-0001';
const LAPTOP = 'device-laptop-0002';

function setup(preset?: Parameters<typeof sequenceIds>[0]) {
  const clock = manualClock(T0);
  const store = memoryStore();
  const lobby = createLobby({ clock, store, ids: sequenceIds(preset) });
  return { clock, store, lobby };
}

/** The legacy status and message of a refused call. */
function refusal(call: () => unknown): [number, string] {
  try {
    call();
  } catch (error) {
    if (error instanceof RoomError) return [error.status, error.message];
    throw error;
  }
  throw new Error('expected a refusal');
}

const legacy = JSON.parse(
  readFileSync(
    new URL('../../../../packages/contracts/test/fixtures/legacy-views.json', import.meta.url),
    'utf8',
  ),
) as Record<string, unknown>;

describe('closing a room (ADMIN-6)', () => {
  it('removes a listed room and answers a missing or practice code with the same notice', () => {
    const { lobby, store } = setup();
    const open = lobby.create({ title: '열린 방', name: '호스트' }, PHONE);
    const practice = lobby.create({ title: '연습', name: '나', mode: 'practice' }, LAPTOP);
    const missing = refusal(() => lobby.close('000000'));
    expect(missing).toEqual([404, '방을 찾을 수 없습니다. 방 코드를 확인해 주세요.']);
    expect(refusal(() => lobby.close(practice.room.code))).toEqual(missing);
    expect(store.get(practice.room.code)).toBeDefined();
    expect(lobby.close(open.room.code)).toBe(open.room);
    expect(store.get(open.room.code)).toBeUndefined();
    expect(lobby.list()).toEqual([]);
  });
});

describe('lobby against the legacy server', () => {
  it('reproduces the recorded legacy lobby views and room list', () => {
    const { lobby } = setup({
      codes: ['543356'],
      players: ['ed23b90f19d7311660', 'a75ed20374dbbcbb05', '8998ccf27f11227435'],
    });
    const host = lobby.create({ title: '기록 방', name: '호스트', startingPieces: 1 }, PHONE);
    const guest = lobby.join('543356', '손님', LAPTOP);
    lobby.setSeat(host, { slot: 3, occupied: true });
    lobby.setBotLevel(host, { slot: 3, difficulty: 'expert' });

    const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;
    // The recording predates the game steps: its `normal` is a new room's step 3 now (GAMES-21).
    const stepped = (view: unknown) => {
      const copy = structuredClone(view) as { settings: { difficulty: string } };
      copy.settings.difficulty = '3';
      return copy;
    };
    expect(json(lobby.view(host))).toEqual(stepped(legacy['lobby-host']));
    expect(json(lobby.view(guest))).toEqual(stepped(legacy['lobby-guest']));
    expect(json(lobby.list())).toEqual(legacy['room-list']);
    expect(roomViewSchema.safeParse(lobby.view(guest)).error).toBeUndefined();
    expect(roomListSchema.safeParse(lobby.list()).error).toBeUndefined();
    expect(
      createRoomResponseSchema.safeParse({ token: host.token, state: host.view }).error,
    ).toBeUndefined();
  });
});

describe('joining', () => {
  it('validates the ID like the legacy server', () => {
    const { lobby } = setup();
    const { room } = lobby.create({ title: '방', name: '호스트' }, PHONE);
    const idMessage = [400, '아이디를 1~16자로 입력해 주세요.'];
    for (const name of ['', '   ', 'a'.repeat(17), 'tab\there', 'zero​width', 42, undefined]) {
      expect(refusal(() => lobby.join(room.code, name, LAPTOP))).toEqual(idMessage);
    }
    expect(refusal(() => lobby.join(room.code, '호스트', LAPTOP))).toEqual([
      409,
      '이 방에서 이미 사용 중인 아이디입니다.',
    ]);
    expect(lobby.join(room.code, `  ${'가'.repeat(16)}  `, LAPTOP).self.name).toBe('가'.repeat(16));
    expect(refusal(() => lobby.join('999999', '손님', LAPTOP))).toEqual([
      404,
      '방을 찾을 수 없습니다. 방 코드를 확인해 주세요.',
    ]);
  });

  it('refuses a full room, a running game and a practice room', () => {
    const { lobby } = setup();
    const small = lobby.create({ title: '둘', name: '호스트', capacity: 2 }, PHONE);
    lobby.join(small.room.code, '손님', LAPTOP);
    expect(refusal(() => lobby.join(small.room.code, '셋째', LAPTOP))).toEqual([
      409,
      '방이 가득 찼습니다.',
    ]);
    const practice = lobby.create({ title: '연습', name: '나', mode: 'practice' }, PHONE);
    expect(refusal(() => lobby.join(practice.room.code, '손님', LAPTOP))).toEqual([
      409,
      '혼자 연습하는 방에는 입장할 수 없어요.',
    ]);
    const running = lobby.create({ title: '진행', name: '호스트' }, PHONE);
    running.room.stage = 'question';
    expect(refusal(() => lobby.join(running.room.code, '손님', LAPTOP))).toEqual([
      409,
      '이미 게임이 시작된 방입니다.',
    ]);
  });

  it('gives each player the room starting pieces', () => {
    const { lobby } = setup();
    const host = lobby.create({ title: '피스', name: '호스트', startingPieces: 4 }, PHONE);
    const guest = lobby.join(host.room.code, '손님', LAPTOP);
    lobby.setSeat(host, { slot: 5, occupied: true });
    expect(host.room.players.map((player) => player.pieces)).toEqual([4, 4, 4]);
    expect(guest.view.players.every((player) => !player.pieceReserved)).toBe(true);
    expect(
      refusal(() => lobby.create({ title: '피스', name: '호스트', startingPieces: 11 }, PHONE)),
    ).toEqual([400, '시작 피스는 0~10개로 설정해 주세요.']);
  });
});

describe('host, bot seats and bot levels', () => {
  it('lets only the host manage bot seats in the lobby', () => {
    const { lobby } = setup();
    const host = lobby.create({ title: '봇', name: '호스트' }, PHONE);
    const guest = lobby.join(host.room.code, '손님', LAPTOP);
    expect(
      refusal(() => {
        lobby.setSeat(guest, { slot: 3, occupied: true });
      }),
    ).toEqual([403, '방장만 자리를 관리할 수 있어요.']);
    lobby.setSeat(host, { slot: 4, occupied: true });
    lobby.setSeat(host, { slot: 3, occupied: true });
    expect(host.room.players.map((player) => [player.slot, player.name])).toEqual([
      [1, '호스트'],
      [2, '손님'],
      [4, '컴퓨터 1'],
      [3, '컴퓨터 2'],
    ]);
    expect(
      refusal(() => {
        lobby.setSeat(host, { slot: 2, occupied: true });
      }),
    ).toEqual([409, '이미 참가자가 있는 자리예요.']);
    expect(
      refusal(() => {
        lobby.setSeat(host, { slot: 2, occupied: false });
      }),
    ).toEqual([409, '봇이 있는 자리만 비울 수 있어요.']);
    expect(
      refusal(() => {
        lobby.setSeat(host, { slot: 17, occupied: true });
      }),
    ).toEqual([400, '바꿀 자리를 확인해 주세요.']);
    lobby.setSeat(host, { slot: 4, occupied: false });
    lobby.setSeat(host, { slot: 5, occupied: true });
    // The freed name is reused, as the legacy server numbers the lowest free computer.
    expect(host.room.players.map((player) => player.name)).toEqual([
      '호스트',
      '손님',
      '컴퓨터 2',
      '컴퓨터 1',
    ]);
    host.room.stage = 'question';
    expect(
      refusal(() => {
        lobby.setSeat(host, { slot: 6, occupied: true });
      }),
    ).toEqual([409, '대기실에서 자리를 바꿀 수 있어요.']);
  });

  it('keeps the room default and per-seat bot levels', () => {
    const { lobby } = setup();
    const host = lobby.create({ title: '봇', name: '호스트' }, PHONE);
    expect(host.room.settings.botDifficulty).toBe('normal');
    lobby.setSeat(host, { slot: 2, occupied: true });
    lobby.setBotLevel(host, { difficulty: 'hard' });
    lobby.setBotLevel(host, { slot: 2, difficulty: 'beginner' });
    expect(lobby.view(host).settings.botDifficulty).toBe('hard');
    expect(lobby.view(host).players[1]?.botDifficulty).toBe('beginner');
    lobby.setBotLevel(host, { slot: 2, difficulty: null });
    expect(lobby.view(host).players[1]?.botDifficulty).toBeNull();
    expect(
      refusal(() => {
        lobby.setBotLevel(host, { difficulty: 'genius' });
      }),
    ).toEqual([400, '기본 봇 난이도를 선택해 주세요.']);
    expect(
      refusal(() => {
        lobby.setBotLevel(host, { slot: 1, difficulty: 'easy' });
      }),
    ).toEqual([409, '봇이 있는 자리의 난이도만 바꿀 수 있어요.']);
    expect(
      refusal(() => {
        lobby.setBotLevel(host, { slot: 2, difficulty: 'genius' });
      }),
    ).toEqual([400, '봇 난이도를 선택해 주세요.']);
  });
});

describe('AI seats (ADMIN-2)', () => {
  const botTwo = () => {
    const { lobby } = setup();
    const host = lobby.create({ title: 'AI', name: '호스트' }, PHONE);
    lobby.setSeat(host, { slot: 2, occupied: true });
    return { lobby, host };
  };

  it('keeps an admin host AI choice on the seat until a level or null replaces it', () => {
    const { lobby, host } = botTwo();
    lobby.setBotLevel(host, { slot: 2, difficulty: 'beginner' });
    lobby.setBotLevel(host, { slot: 2, difficulty: 'ai-liquid' }, true);
    expect(lobby.view(host).players[1]).toMatchObject({
      botAi: 'ai-liquid',
      botDifficulty: 'beginner',
    });
    // The choice survives a store round trip (one JSON row per room, ARCH-9).
    const restored = JSON.parse(JSON.stringify(host.room)) as typeof host.room;
    expect(restored.players[1]?.botAi).toBe('ai-liquid');
    expect(lobby.view(host).players[0]).not.toHaveProperty('botAi');

    lobby.setBotLevel(host, { slot: 2, difficulty: 'expert' });
    expect(lobby.view(host).players[1]).not.toHaveProperty('botAi');
    lobby.setBotLevel(host, { slot: 2, difficulty: 'ai-jev' }, true);
    lobby.setBotLevel(host, { slot: 2, difficulty: null });
    expect(lobby.view(host).players[1]).not.toHaveProperty('botAi');
  });

  it('refuses an AI choice from a non-admin or without a seat, and changes nothing', () => {
    const { lobby, host } = botTwo();
    expect(
      refusal(() => {
        lobby.setBotLevel(host, { slot: 2, difficulty: 'ai-jev' });
      }),
    ).toEqual([403, '관리자만 AI를 고를 수 있어요.']);
    for (const admin of [true, false]) {
      expect(
        refusal(() => {
          lobby.setBotLevel(host, { difficulty: 'ai-jev' }, admin);
        })[0],
      ).toBe(admin ? 400 : 403);
    }
    expect(host.room.players[1]?.botAi).toBeUndefined();
    expect(host.room.settings.botDifficulty).toBe('normal');
    expect(host.room.settings).not.toHaveProperty('botAi');
  });
});

describe('leaving', () => {
  it('passes the host to the first human and closes a room with only bots left', () => {
    const { lobby, store } = setup();
    const host = lobby.create({ title: '떠남', name: '호스트' }, PHONE);
    lobby.setSeat(host, { slot: 2, occupied: true });
    const guest = lobby.join(host.room.code, '손님', LAPTOP);
    lobby.leave(host);
    expect(host.room.hostId).toBe(guest.self.id);
    expect(refusal(() => lobby.resume(host.room.code, host.token, PHONE))).toEqual([
      403,
      '방에 다시 입장해 주세요.',
    ]);
    lobby.leave(guest);
    expect(store.get(host.room.code)).toBeUndefined();
  });
});

describe('room lifetime', () => {
  it('removes a room 12 hours after its last change', () => {
    const { lobby, clock, store } = setup();
    const quiet = lobby.create({ title: '조용', name: '호스트' }, PHONE);
    const practice = lobby.create({ title: '연습', name: '나', mode: 'practice' }, LAPTOP);
    const busy = lobby.create({ title: '바쁨', name: '호스트' }, PHONE);
    clock.advance(ROOM_LIMITS.idleMs - 1000);
    lobby.setSeat(busy, { slot: 2, occupied: true });
    clock.advance(1000);
    // Exactly 12 hours idle stays, as the legacy server removes only past the lifetime.
    expect(lobby.list().map((room) => room.title)).toEqual(['바쁨', '조용']);
    expect(store.get(practice.room.code)).toBeDefined();
    clock.advance(1);
    expect(lobby.list().map((room) => room.title)).toEqual(['바쁨']);
    expect(store.get(quiet.room.code)).toBeUndefined();
    expect(store.get(practice.room.code)).toBeUndefined();
    expect(refusal(() => lobby.resume(quiet.room.code, quiet.token, PHONE))[0]).toBe(404);
    clock.advance(ROOM_LIMITS.idleMs - 1001);
    expect(lobby.list()).toHaveLength(1);
    clock.advance(1);
    expect(lobby.list()).toHaveLength(0);
  });
});

describe('seat tokens and devices', () => {
  it('binds the token to the device that joined', () => {
    const { lobby } = setup();
    const host = lobby.create({ title: '기기', name: '호스트' }, PHONE);
    const guest = lobby.join(host.room.code, '손님', LAPTOP);
    expect(guest.token).toMatch(/^[a-f0-9]{48}$/);
    expect(guest.token).not.toBe(host.token);

    const resumed = lobby.resume(host.room.code, guest.token, LAPTOP);
    expect(resumed.self).toBe(guest.self);
    expect(lobby.view(resumed).selfId).toBe(guest.self.id);

    expect(refusal(() => lobby.resume(host.room.code, guest.token, PHONE))).toEqual([
      403,
      '방에 다시 입장해 주세요.',
    ]);
    expect(refusal(() => lobby.resume(host.room.code, 'f'.repeat(48), LAPTOP))[0]).toBe(403);
    // A bot seat has no token to resume.
    lobby.setSeat(host, { slot: 3, occupied: true });
    expect(refusal(() => lobby.resume(host.room.code, '', LAPTOP))[0]).toBe(403);
  });
});
