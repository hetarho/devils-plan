import {
  createRoomResponseSchema,
  errorBodySchema,
  roomListSchema,
  type CreateRoomRequest,
  type RoomSummary,
} from '@archive/contracts';
import { NET_CONFIG } from './config.ts';

// The two HTTP calls of the room flow (ARCH-8): the room list and room creation. Everything inside a
// room goes over the WebSocket.

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** The header carrying the device ID that a created seat's token is bound to (PLAY-13). */
export const DEVICE_HEADER = 'X-Device-Id';

export const CONNECTION_MESSAGE = '서버에 연결할 수 없어요. 다시 시도해 주세요.';
const UNREADABLE_MESSAGE = '서버 응답을 읽을 수 없어요. 다시 시도해 주세요.';
const FAILED_MESSAGE = '요청을 처리할 수 없어요.';

/** A failed room request; `code` is "connection" when no usable answer came back. */
export class RoomRequestError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function request(fetchFn: FetchLike, path: string, init: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchFn(path, {
      ...init,
      signal: AbortSignal.timeout(NET_CONFIG.requestTimeoutMs),
    });
  } catch {
    throw new RoomRequestError(CONNECTION_MESSAGE, undefined, 'connection');
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new RoomRequestError(UNREADABLE_MESSAGE, response.status, 'connection');
  }
  if (!response.ok) {
    const body = errorBodySchema.safeParse(data);
    throw new RoomRequestError(
      body.success ? body.data.message : FAILED_MESSAGE,
      response.status,
      body.success ? body.data.code : undefined,
    );
  }
  return data;
}

/** The open rooms, as listed on the room screen (PLAY-3). */
export async function fetchRooms(fetchFn: FetchLike): Promise<RoomSummary[]> {
  const data = await request(fetchFn, '/api/rooms', { method: 'GET' });
  const list = roomListSchema.safeParse(data);
  if (!list.success) throw new RoomRequestError(UNREADABLE_MESSAGE, undefined, 'connection');
  return list.data;
}

/** Opens a room; the creator's seat token and the first view come back. */
export async function postRoom(fetchFn: FetchLike, deviceId: string, body: CreateRoomRequest) {
  const data = await request(fetchFn, '/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [DEVICE_HEADER]: deviceId },
    body: JSON.stringify(body),
  });
  const created = createRoomResponseSchema.safeParse(data);
  if (!created.success) throw new RoomRequestError(UNREADABLE_MESSAGE, undefined, 'connection');
  return created.data;
}
