import { deviceIdSchema } from '@archive/contracts';
import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import {
  type Body,
  type Clock,
  type Ids,
  ROOM_LIMITS,
  RoomError,
  type Store,
  createLobby,
  need,
} from './rooms/index.ts';

// HTTP under /api (ARCH-8): health, the room list and room creation. Everything else in a room goes
// over the WebSocket, which reaches the same lobby.

export interface AppDeps {
  clock: Clock;
  store: Store;
  ids: Ids;
  /** The build's commit SHA, sent by health and on connect (PLAY-14). */
  version: string;
}

/** The header carrying the browser's device ID, which a seat token is bound to (PLAY-13). */
export const DEVICE_HEADER = 'X-Device-Id';

async function readJson(request: Request): Promise<Body> {
  const text = await request.text();
  need(text.length <= ROOM_LIMITS.bodyMax, 413, '전송 값이 너무 깁니다.');
  let data: unknown;
  try {
    data = JSON.parse(text || '{}');
  } catch {
    data = null;
  }
  need(
    data !== null && typeof data === 'object' && !Array.isArray(data),
    400,
    '요청 값을 읽을 수 없습니다.',
  );
  return data as Body;
}

export function createApp({ clock, store, ids, version }: AppDeps) {
  const lobby = createLobby({ clock, store, ids });
  const app = new Hono()
    .use('/api/*', async (c, next) => {
      await next();
      c.header('Cache-Control', 'no-store');
    })
    .get('/api/health', (c) => c.json({ ok: true, version }))
    .get('/api/rooms', (c) => {
      c.header('X-Room-Series', '1');
      return c.json(lobby.list());
    })
    .post('/api/rooms', async (c) => {
      const body = await readJson(c.req.raw);
      const deviceId = deviceIdSchema.safeParse(c.req.header(DEVICE_HEADER));
      need(deviceId.success, 400, '기기 정보를 확인할 수 없어요. 페이지를 새로 고쳐 주세요.');
      const { token, view } = lobby.create(body, deviceId.data);
      return c.json({ token, state: view }, 201);
    })
    .notFound((c) =>
      c.json(
        {
          message: c.req.path.startsWith('/api/')
            ? '요청한 메뉴가 없습니다.'
            : '페이지를 찾을 수 없습니다.',
        },
        404,
      ),
    )
    .onError((error, c) => {
      if (error instanceof RoomError) {
        return c.json(
          { message: error.message, ...(error.code && { code: error.code }) },
          error.status as ContentfulStatusCode,
        );
      }
      console.error(error);
      return c.json({ message: '요청을 처리할 수 없어요. 잠시 후 다시 시도해 주세요.' }, 500);
    });
  return { app, lobby };
}
