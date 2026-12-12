import type { BotLevel } from '@archive/engine';
import { isBotLevel } from '@archive/engine';
import { isAiBot, type RoomSummary, type RoomView } from '@archive/contracts';
import { need } from './errors.ts';
import { ROOM_LIMITS } from './limits.ts';
import type { Player, Room } from './model.ts';
import type { Clock, Ids, Store } from './ports.ts';
import { type Body, roomSettings } from './settings.ts';
import { lobbyView, roomSummary } from './view.ts';

// Rooms, lobby membership, seats, bots and device identity, ported from the legacy server
// (server.mjs) with its messages and limits.

export interface LobbyDeps {
  clock: Clock;
  store: Store;
  ids: Ids;
}

/** A player's seat in a room, resolved from the seat token and the device it is bound to. */
export interface Seat {
  room: Room;
  self: Player;
}

/** What a create or join hands back: the seat token and the room as the new seat sees it. */
export interface Seated extends Seat {
  token: string;
  view: RoomView;
}

const hasControl = (text: string) => /\p{C}/u.test(text);
const NO_ROOM = '방을 찾을 수 없습니다. 방 코드를 확인해 주세요.';
const REJOIN = '방에 다시 입장해 주세요.';

function freeSlot(room: Room): number {
  for (let slot = 1; slot <= room.settings.capacity; slot += 1) {
    if (!room.players.some((player) => player.slot === slot)) return slot;
  }
  return room.settings.capacity + 1;
}

export function createLobby({ clock, store, ids }: LobbyDeps) {
  function newPlayer(room: Room, value: unknown, slot = freeSlot(room)): Player {
    const name = typeof value === 'string' ? value.trim() : '';
    need(
      name.length > 0 && name.length <= ROOM_LIMITS.nameMax && !hasControl(name),
      400,
      `아이디를 1~${String(ROOM_LIMITS.nameMax)}자로 입력해 주세요.`,
    );
    need(
      !room.players.some((player) => player.name.toLowerCase() === name.toLowerCase()),
      409,
      '이 방에서 이미 사용 중인 아이디입니다.',
    );
    return {
      id: ids.playerId(),
      name,
      slot,
      pieces: room.settings.startingPieces,
      pieceReserved: false,
      pieceBonus: 0,
      piecesEarned: 0,
      score: 0,
      gameScores: [],
      answer: null,
      feedback: null,
    };
  }

  function seatHuman(room: Room, name: unknown, deviceId: string): Player {
    const player = { ...newPlayer(room, name), token: ids.seatToken(), deviceId };
    room.players.push(player);
    return player;
  }

  function addBot(room: Room, slot: number): void {
    let sequence = 1;
    while (room.players.some((player) => player.name === `컴퓨터 ${String(sequence)}`))
      sequence += 1;
    room.players.push({ ...newPlayer(room, `컴퓨터 ${String(sequence)}`, slot), bot: true });
  }

  /** Records a change: the room's idle clock restarts and the store writes it. */
  function touch(room: Room, now = clock.now()): void {
    room.updated = now;
    store.set(room);
  }

  function removeIfIdle(room: Room, now: number): boolean {
    const expired = now - room.updated > ROOM_LIMITS.idleMs;
    if (expired) store.delete(room.code);
    return expired;
  }

  /** Removes every room unchanged for longer than `ROOM_LIMITS.idleMs` (ARCH-8). */
  function sweep(now = clock.now()): void {
    for (const room of store.rooms()) removeIfIdle(room, now);
  }

  function seated(room: Room, self: Player, now: number): Seated {
    return { room, self, token: self.token ?? '', view: lobbyView(room, self, now) };
  }

  function findRoom(code: string): Room {
    sweep();
    const room = store.get(code);
    need(room, 404, NO_ROOM);
    return room;
  }

  return {
    sweep,

    /** Open rooms, newest first; practice rooms stay off the list (PLAY-7). */
    list(): RoomSummary[] {
      const now = clock.now();
      const summaries: RoomSummary[] = [];
      for (const room of store.rooms()) {
        if (removeIfIdle(room, now) || room.settings.mode === 'practice') continue;
        summaries.push(roomSummary(room));
      }
      return summaries.reverse();
    },

    /** Opens a room with its creator as host, seated on the given device. */
    create(body: Body, deviceId: string): Seated {
      const now = clock.now();
      sweep(now);
      need(store.size() < ROOM_LIMITS.maxRooms, 503, '지금은 새 방을 만들 수 없습니다.');
      let code: string;
      do code = ids.roomCode();
      while (store.get(code));
      const room: Room = {
        code,
        settings: roomSettings(body),
        openLobby: body.game === undefined && body.games === undefined,
        stage: 'lobby',
        players: [],
        hostId: '',
        round: 0,
        gameIndex: 0,
        updated: now,
      };
      const host = seatHuman(room, body.name, deviceId);
      room.hostId = host.id;
      touch(room, now);
      return seated(room, host, now);
    },

    /** Seats a new player in a lobby that still admits players. */
    join(code: string, name: unknown, deviceId: string): Seated {
      const room = findRoom(code);
      need(room.settings.mode !== 'practice', 409, '혼자 연습하는 방에는 입장할 수 없어요.');
      need(room.stage === 'lobby', 409, '이미 게임이 시작된 방입니다.');
      need(room.players.length < room.settings.capacity, 409, '방이 가득 찼습니다.');
      const player = seatHuman(room, name, deviceId);
      const now = clock.now();
      touch(room, now);
      return seated(room, player, now);
    },

    /** The seat a token holds, only on the device it was issued to (PLAY-13). */
    resume(code: string, token: string, deviceId: string): Seat {
      const room = findRoom(code);
      const self = room.players.find((player) => !player.bot && player.token === token);
      need(self?.deviceId === deviceId, 403, REJOIN);
      touch(room);
      return { room, self };
    },

    /** Removes a listed room at an admin's request; a practice room answers like a missing one (ADMIN-5, ADMIN-6). */
    close(code: string): Room {
      const room = findRoom(code);
      need(room.settings.mode !== 'practice', 404, NO_ROOM);
      store.delete(room.code);
      return room;
    },

    view({ room, self }: Seat): RoomView {
      return lobbyView(room, self, clock.now());
    },

    /** Leaves the room: the resume ends, the host passes to the first human, an empty room closes. */
    leave({ room, self }: Seat): void {
      room.players = room.players.filter((player) => player !== self);
      const firstHuman = room.players.find((player) => !player.bot);
      if (!firstHuman) {
        store.delete(room.code);
        return;
      }
      if (room.hostId === self.id) room.hostId = firstHuman.id;
      touch(room);
    },

    /** The host fills an empty seat with a computer or empties a computer's seat (GAMES-11). */
    setSeat({ room, self }: Seat, body: Body): void {
      need(room.hostId === self.id, 403, '방장만 자리를 관리할 수 있어요.');
      need(room.stage === 'lobby', 409, '대기실에서 자리를 바꿀 수 있어요.');
      const { slot, occupied } = body;
      need(
        typeof slot === 'number' &&
          Number.isInteger(slot) &&
          slot >= 1 &&
          slot <= room.settings.capacity &&
          typeof occupied === 'boolean',
        400,
        '바꿀 자리를 확인해 주세요.',
      );
      const player = room.players.find((entry) => entry.slot === slot);
      if (occupied) {
        need(!player, 409, '이미 참가자가 있는 자리예요.');
        addBot(room, slot);
      } else {
        need(player?.bot, 409, '봇이 있는 자리만 비울 수 있어요.');
        room.players = room.players.filter((entry) => entry !== player);
      }
      touch(room);
    },

    /**
     * The host sets the room's bot level, or one bot seat's level; null returns it to the default.
     * An AI choice needs an admin connection and a seat; a level or null removes it (ADMIN-2).
     */
    setBotLevel({ room, self }: Seat, body: Body, admin = false): void {
      need(room.hostId === self.id, 403, '방장만 자리를 관리할 수 있어요.');
      need(room.stage === 'lobby', 409, '대기실에서 자리를 바꿀 수 있어요.');
      const { slot, difficulty } = body;
      if (isAiBot(difficulty)) {
        need(admin, 403, '관리자만 AI를 고를 수 있어요.');
        need(slot !== undefined, 400, 'AI는 봇 자리마다 골라 주세요.');
      }
      if (slot === undefined) {
        need(isBotLevel(difficulty), 400, '기본 봇 난이도를 선택해 주세요.');
        room.settings.botDifficulty = difficulty;
      } else {
        need(
          typeof slot === 'number' &&
            Number.isInteger(slot) &&
            slot >= 1 &&
            slot <= room.settings.capacity,
          400,
          '봇 자리를 확인해 주세요.',
        );
        const bot = room.players.find((player) => player.slot === slot);
        need(bot?.bot, 409, '봇이 있는 자리의 난이도만 바꿀 수 있어요.');
        need(
          difficulty === null || isBotLevel(difficulty) || isAiBot(difficulty),
          400,
          '봇 난이도를 선택해 주세요.',
        );
        if (isAiBot(difficulty)) {
          bot.botAi = difficulty;
        } else {
          delete bot.botAi;
          if (difficulty === null) delete bot.botDifficulty;
          else bot.botDifficulty = difficulty satisfies BotLevel;
        }
      }
      touch(room);
    },
  };
}

export type Lobby = ReturnType<typeof createLobby>;
