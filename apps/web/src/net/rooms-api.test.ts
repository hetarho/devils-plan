import { describe, expect, it } from 'vitest';
import { DEVICE, TOKEN, lobbyView } from './fake-server.ts';
import { DEVICE_HEADER, RoomRequestError, fetchRooms, postRoom } from './rooms-api.ts';
import type { FetchLike } from './rooms-api.ts';

const json =
  (status: number, body: unknown): FetchLike =>
  () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('room HTTP client', () => {
  it('reads the room list and rejects a list outside the contract', async () => {
    const rooms = [{ code: '123456', title: '방', stage: 'lobby', players: 1, capacity: 4 }];
    expect(await fetchRooms(json(200, rooms))).toEqual(rooms);
    await expect(fetchRooms(json(200, [{ code: 'x' }]))).rejects.toMatchObject({
      code: 'connection',
    });
  });

  it('posts a room with the device header and returns the seat token and view', async () => {
    const calls: { path: string; init: RequestInit | undefined }[] = [];
    let posted = '';
    const state = lobbyView('123456', ['가']);
    const fetchFn: FetchLike = (path, init) => {
      calls.push({ path, init });
      posted = typeof init?.body === 'string' ? init.body : '';
      return Promise.resolve(
        new Response(JSON.stringify({ token: TOKEN, state }), { status: 201 }),
      );
    };
    const created = await postRoom(fetchFn, DEVICE, { name: '가', title: '방', mode: 'casual' });
    expect(created.token).toBe(TOKEN);
    expect(created.state.code).toBe('123456');
    expect(calls[0]?.path).toBe('/api/rooms');
    expect(calls[0]?.init?.method).toBe('POST');
    expect((calls[0]?.init?.headers as Record<string, string>)[DEVICE_HEADER]).toBe(DEVICE);
    expect(JSON.parse(posted)).toEqual({
      name: '가',
      title: '방',
      mode: 'casual',
    });
  });

  it('turns a refusal into its message and a dead network into a connection error', async () => {
    const refused = postRoom(json(409, { message: '방이 가득 찼어요.', code: 'full' }), DEVICE, {
      name: '가',
      title: '방',
    });
    await expect(refused).rejects.toMatchObject({
      message: '방이 가득 찼어요.',
      status: 409,
      code: 'full',
    });
    const offline: FetchLike = () => Promise.reject(new TypeError('network'));
    const error = await fetchRooms(offline).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RoomRequestError);
    expect(error).toMatchObject({ code: 'connection' });
    const garbled: FetchLike = () => Promise.resolve(new Response('<html>', { status: 502 }));
    await expect(fetchRooms(garbled)).rejects.toMatchObject({ code: 'connection', status: 502 });
  });
});
