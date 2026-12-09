import { GAMES } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import legacy from '../test/fixtures/legacy-views.json' with { type: 'json' };
import { GAME_VIEWS } from './games/index.ts';
import { clientMessageSchema, serverMessageSchema } from './messages.ts';
import { errorBodySchema, payloadKey, roomListSchema, roomViewSchema } from './room.ts';

// legacy-views.json was recorded from a running legacy server (server.mjs) over HTTP: a lobby seen by
// the host and a guest, a tournament interlude, the room list, an HTTP error, and for every catalogue
// game the opening view of the host and a guest and the host's result screen.
const games: Record<string, Record<string, unknown>> = legacy.games;

// The recording predates the game steps, so its `gameDifficulty: "normal"` is step 3 in a view now (GAMES-21).
const current = (view: unknown): unknown =>
  JSON.parse(JSON.stringify(view).replaceAll('"gameDifficulty":"normal"', '"gameDifficulty":"3"'));

describe('legacy room views', () => {
  it.each([legacy['lobby-host'], legacy['lobby-guest'], legacy['tournament-interlude']])(
    'lobby and tournament view %#',
    (view) => {
      expect(roomViewSchema.safeParse(current(view)).error).toBeUndefined();
    },
  );

  it('cover every catalogue game', () => {
    // A legend entry shows its engine's view, so it has no view schema of its own. A legend game with its own
    // engine has a schema and is tested beside it (games/<id>.test.ts), not in the legacy recording.
    const own = GAMES.filter((game) => !game.engine).map((game) => game.id);
    const recorded = GAMES.filter((game) => game.bundle === 'season3').map((game) => game.id);
    expect(Object.keys(games).sort()).toEqual(recorded.sort());
    expect(Object.keys(GAME_VIEWS).sort()).toEqual(own.sort());
  });

  it.each(Object.keys(games))('%s parses in play and on the result screen', (id) => {
    const views = games[id] ?? {};
    expect(roomViewSchema.parse(current(views.finished)).stage).toBe('finished');
    // The game's own payload sits where games/<id>.ts checks it.
    expect(roomViewSchema.parse(current(views.play))[payloadKey(id)]).toBeDefined();
    for (const view of Object.values(views)) {
      expect(roomViewSchema.safeParse(current(view)).error).toBeUndefined();
    }
  });

  it('shows a game step in the view and no older name', () => {
    const view = current(games['cube-count']?.play) as { gameDifficulty: string };
    expect(roomViewSchema.safeParse(view).error).toBeUndefined();
    expect(roomViewSchema.safeParse({ ...view, gameDifficulty: 'normal' }).success).toBe(false);
  });

  it('room list and HTTP error bodies', () => {
    expect(roomListSchema.safeParse(legacy['room-list']).error).toBeUndefined();
    expect(errorBodySchema.safeParse(legacy['error-start']).error).toBeUndefined();
  });

  it('rejects a view without its seat or with an unknown game', () => {
    const view = legacy['lobby-host'];
    expect(roomViewSchema.safeParse({ ...view, selfId: undefined }).success).toBe(false);
    expect(roomViewSchema.safeParse({ ...view, gameId: 'garden' }).success).toBe(false);
  });
});

describe('messages', () => {
  const view = legacy['lobby-guest'];

  it('accept the hello, room and game messages', () => {
    for (const message of [
      { type: 'hello', deviceId: 'd'.repeat(22), version: 'abc1234' },
      {
        type: 'hello',
        deviceId: 'd'.repeat(22),
        version: 'abc1234',
        resume: { room: '123456', token: 'a'.repeat(48) },
      },
      { type: 'room.join', room: '123456', name: '손님' },
      { type: 'room.botLevel', slot: 3, difficulty: null },
      { type: 'room.tournament', step: { kind: 'token', target: null } },
      { type: 'game.act', gameIndex: 0, turn: 'race/1/0', action: { type: 'buzz' } },
      { type: 'game.answer', gameIndex: 0, round: 0, value: 12 },
    ]) {
      expect(clientMessageSchema.safeParse(message).error).toBeUndefined();
    }
  });

  it('refuse malformed client messages', () => {
    for (const message of [
      { type: 'hello', deviceId: 'short', version: 'abc' },
      { type: 'room.join', room: '12345', name: '손님' },
      { type: 'room.join', room: '123456', name: ' '.repeat(3) },
      { type: 'room.botLevel', difficulty: 'impossible' },
      { type: 'game.act', gameIndex: 0, turn: 1, action: {} },
      { type: 'turn' },
    ]) {
      expect(clientMessageSchema.safeParse(message).success).toBe(false);
    }
  });

  it('accept the server messages', () => {
    for (const message of [
      { type: 'welcome', version: 'abc1234', deviceId: 'd'.repeat(22) },
      { type: 'view', view },
      {
        type: 'rejected',
        request: 'game.act',
        reason: '이미 지나간 차례예요.',
        code: 'stale_turn',
      },
      { type: 'seatHeld', room: '123456' },
      { type: 'error', message: '방장만 진행할 수 있습니다.' },
    ]) {
      expect(serverMessageSchema.safeParse(message).error).toBeUndefined();
    }
  });
});
