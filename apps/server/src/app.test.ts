import { createRoomResponseSchema, errorBodySchema, roomListSchema } from '@archive/contracts';
import { testClient } from 'hono/testing';
import { describe, expect, it } from 'vitest';
import { DEVICE_HEADER, createApp } from './app.ts';
import { ROOM_LIMITS, memoryStore } from './rooms/index.ts';
import { manualClock, sequenceIds } from './rooms/testing.ts';

const DEVICE = { [DEVICE_HEADER]: 'device-phone-0001' };

function setup() {
  const clock = manualClock(1796634000000);
  const { app, lobby } = createApp({
    clock,
    store: memoryStore(),
    ids: sequenceIds(),
    version: 'abc1234',
  });
  return { clock, app, lobby, client: testClient(app) };
}

describe('HTTP api', () => {
  it('reports health with the build version', async () => {
    const { client } = setup();
    const response = await client.api.health.$get();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, version: 'abc1234' });
  });

  it('creates and lists rooms as the legacy server does', async () => {
    const { client } = setup();
    const created = await client.api.rooms.$post(undefined, {
      init: { body: JSON.stringify({ title: '첫 방', name: '호스트' }), headers: DEVICE },
    });
    expect(created.status).toBe(201);
    const body = createRoomResponseSchema.parse(await created.json());
    expect(body.state.players.map((player) => player.name)).toEqual(['호스트']);
    expect(body.state.hostId).toBe(body.state.selfId);

    await client.api.rooms.$post(undefined, {
      init: {
        body: JSON.stringify({ title: '연습', name: '나', mode: 'practice' }),
        headers: DEVICE,
      },
    });
    const listed = await client.api.rooms.$get();
    expect(listed.headers.get('X-Room-Series')).toBe('1');
    expect(listed.headers.get('Cache-Control')).toBe('no-store');
    expect(roomListSchema.parse(await listed.json())).toEqual([
      { code: body.state.code, title: '첫 방', stage: 'lobby', players: 1, capacity: 16 },
    ]);
  });

  it('refuses a 201st room with the legacy message', async () => {
    const { client } = setup();
    for (let index = 0; index < ROOM_LIMITS.maxRooms; index += 1) {
      const response = await client.api.rooms.$post(undefined, {
        init: {
          body: JSON.stringify({ title: `방 ${String(index)}`, name: '호스트' }),
          headers: DEVICE,
        },
      });
      expect(response.status).toBe(201);
    }
    const refused = await client.api.rooms.$post(undefined, {
      init: { body: JSON.stringify({ title: '하나 더', name: '호스트' }), headers: DEVICE },
    });
    expect(refused.status).toBe(503);
    expect(await refused.json()).toEqual({ message: '지금은 새 방을 만들 수 없습니다.' });
  });

  it('frees room slots once idle rooms expire', async () => {
    const { client, clock, lobby } = setup();
    for (let index = 0; index < ROOM_LIMITS.maxRooms; index += 1) {
      lobby.create({ title: `방 ${String(index)}`, name: '호스트' }, 'device-phone-0001');
    }
    clock.advance(ROOM_LIMITS.idleMs + 1);
    const response = await client.api.rooms.$post(undefined, {
      init: { body: JSON.stringify({ title: '새 방', name: '호스트' }), headers: DEVICE },
    });
    expect(response.status).toBe(201);
  });

  it('answers refused and unreadable requests with the legacy messages', async () => {
    const { app, client } = setup();
    const cases: [string, Record<string, string>, number, string][] = [
      ['{', DEVICE, 400, '요청 값을 읽을 수 없습니다.'],
      ['[]', DEVICE, 400, '요청 값을 읽을 수 없습니다.'],
      [JSON.stringify({ title: 'x'.repeat(5000) }), DEVICE, 413, '전송 값이 너무 깁니다.'],
      [
        JSON.stringify({ title: '', name: '호스트' }),
        DEVICE,
        400,
        '방 이름을 1~32자로 입력해 주세요.',
      ],
      [JSON.stringify({ title: '방', name: '' }), DEVICE, 400, '아이디를 1~16자로 입력해 주세요.'],
      [
        JSON.stringify({ title: '방', name: '호스트', capacity: 17 }),
        DEVICE,
        400,
        '정원은 1~16명으로 설정해 주세요.',
      ],
      [
        JSON.stringify({ title: '방', name: '호스트', mode: 'casual', game: 'cube-count' }),
        DEVICE,
        400,
        '모드 방에서는 대기실에서 게임을 골라 주세요.',
      ],
      [
        JSON.stringify({ title: '방', name: '호스트', games: ['garden'] }),
        DEVICE,
        400,
        '게임을 확인해 주세요.',
      ],
      [
        JSON.stringify({ title: '방', name: '호스트' }),
        {},
        400,
        '기기 정보를 확인할 수 없어요. 페이지를 새로 고쳐 주세요.',
      ],
    ];
    for (const [body, headers, status, message] of cases) {
      const response = await client.api.rooms.$post(undefined, { init: { body, headers } });
      expect([response.status, errorBodySchema.parse(await response.json()).message]).toEqual([
        status,
        message,
      ]);
    }
    const missing = await app.request('/api/nowhere');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ message: '요청한 메뉴가 없습니다.' });
  });

  it('keeps a preset series capacity within its games', async () => {
    const { client } = setup();
    const response = await client.api.rooms.$post(undefined, {
      init: {
        body: JSON.stringify({ title: '시리즈', name: '호스트', games: ['cube-count'], rounds: 3 }),
        headers: DEVICE,
      },
    });
    const { state } = createRoomResponseSchema.parse(await response.json());
    expect(state.mode).toBe('series');
    expect(state.settings).toMatchObject({ game: 'cube-count', rounds: 3, difficulty: 'normal' });
    expect(state.settings.botDifficulty).toBeUndefined();
  });
});
