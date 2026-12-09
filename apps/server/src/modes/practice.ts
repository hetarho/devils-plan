import { type ClientMessage, isAiBot } from '@archive/contracts';
import { GAME_BY_ID, GAMES, practiceSeatCount, toGameLevel } from '@archive/engine';
import { type Lobby, type Seat, need } from '../rooms/index.ts';
import type { Matches } from '../match/index.ts';
import { type ModeRoom, modeRoom } from './model.ts';

// Practice: one person's room, where computers fill the seats of a game that needs opponents
// (PLAY-7) and a finished game offers 한 판 더 at a chosen difficulty (PLAY-9). Ported from the
// legacy `seatPracticeBots`, `openLobbyMatch` and the `replay` action (server.mjs).

export type PracticeStart = Omit<Extract<ClientMessage, { type: 'room.start' }>, 'type'>;

export function createPractice({ lobby, matches }: { lobby: Lobby; matches: Matches }) {
  const hostOf = (room: ModeRoom, fallback: Seat): Seat => ({
    room,
    self: room.players.find((player) => player.id === room.hostId) ?? fallback.self,
  });

  /** Empties the seats the room filled for the last game. */
  function clearBots(room: ModeRoom, host: Seat): void {
    const ids = room.practiceBots ?? [];
    for (const player of room.players.filter((entry) => ids.includes(entry.id))) {
      lobby.setSeat(host, { slot: player.slot, occupied: false });
    }
    delete room.practiceBots;
  }

  /** Fills the room up to `count` seats with computers, in the lowest free slots. */
  function seatBots(room: ModeRoom, host: Seat, count: number): void {
    const added: string[] = [];
    for (let slot = 1; room.players.length < count && slot <= room.settings.capacity; slot += 1) {
      if (room.players.some((player) => player.slot === slot)) continue;
      lobby.setSeat(host, { slot, occupied: true });
      const bot = room.players.find((player) => player.slot === slot);
      if (bot) added.push(bot.id);
    }
    if (added.length) room.practiceBots = added;
  }

  const practice = {
    /** Starts the chosen game with the practice seats filled; a refused start leaves the lobby as it was. */
    start(seat: Seat, body: PracticeStart, admin = false): void {
      const room = modeRoom(seat.room);
      const game = body.game === undefined ? undefined : GAME_BY_ID.get(body.game);
      // An unknown game or a non-host request gets the match runtime's own refusal, with nothing seated.
      if (!game || room.hostId !== seat.self.id || room.stage !== 'lobby') {
        matches.start(seat, body);
        return;
      }
      need(
        (body.botAi === undefined && !(body.bots ?? []).some(isAiBot)) || admin,
        403,
        '관리자만 AI를 고를 수 있어요.',
      );
      const count = practiceSeatCount(game, body.matchVariant);
      // Observe mode is an admin's, and only where a computer sits at the table (ADMIN-7).
      const observe = body.observe === true;
      if (observe) {
        need(admin, 403, '관리자만 관전할 수 있어요.');
        need(count > 1, 409, '컴퓨터와 하는 게임만 관전할 수 있어요.');
      }
      const host = hostOf(room, seat);
      const level = room.settings.botDifficulty;
      const ai = room.settings.botAi;
      const botSeats = room.settings.botSeats;
      const watched = room.settings.observe;
      clearBots(room, host);
      // The admin is one of the room's players, so observe seats `count` computers beside them.
      seatBots(room, host, observe ? count + 1 : count);
      const seated = room.practiceBots;
      if (count > 1 && body.botDifficulty !== undefined) {
        room.settings.botDifficulty = body.botDifficulty;
      }
      // The AI choice fills this game's computer seats only; a start without it clears the last one.
      delete room.settings.botAi;
      if (count > 1 && body.botAi !== undefined) {
        room.settings.botAi = body.botAi;
        for (const player of room.players.filter((entry) => seated?.includes(entry.id))) {
          player.botAi = body.botAi;
        }
      }
      // Each computer seat takes its own choice, in the order of their names (ascending slot); a seat
      // without an entry keeps the older single fill above or follows the room level (GAMES-11).
      delete room.settings.botSeats;
      if (body.bots !== undefined) room.settings.botSeats = body.bots;
      const seatedPlayers = room.players
        .filter((entry) => seated?.includes(entry.id))
        .sort((a, b) => a.slot - b.slot);
      body.bots?.forEach((choice, index) => {
        const player = seatedPlayers[index];
        if (!player) return;
        if (isAiBot(choice)) {
          player.botAi = choice;
          delete player.botDifficulty;
        } else {
          player.botDifficulty = choice;
          delete player.botAi;
        }
      });
      if (observe) room.settings.observe = true;
      else delete room.settings.observe;
      // The runtime casts the room's players, so the computers alone take the table and the admin
      // watches from outside the cast, out of every award and score (ADMIN-7).
      const everyone = room.players;
      if (observe) room.players = everyone.filter((entry) => seated?.includes(entry.id));
      try {
        matches.start(host, body);
      } catch (error) {
        if (observe) room.players = everyone;
        clearBots(room, host);
        if (level === undefined) delete room.settings.botDifficulty;
        else room.settings.botDifficulty = level;
        if (ai === undefined) delete room.settings.botAi;
        else room.settings.botAi = ai;
        if (botSeats === undefined) delete room.settings.botSeats;
        else room.settings.botSeats = botSeats;
        if (watched === undefined) delete room.settings.observe;
        else room.settings.observe = watched;
        throw error;
      }
      if (observe) room.players = everyone;
      if (seated) room.practiceBots = seated;
    },

    /** 한 판 더: the same game and progression again, at the chosen difficulty and without the picker. */
    replay(seat: Seat, difficulty: NonNullable<PracticeStart['difficulty']>): void {
      const room = modeRoom(seat.room);
      need(room.settings.mode === 'practice', 409, '연습 방에서만 한 판 더를 할 수 있어요.');
      need(room.hostId === seat.self.id, 403, '방장만 진행할 수 있습니다.');
      need(room.stage === 'finished', 409, '게임을 끝낸 후 다시 시작할 수 있습니다.');
      const { game, matchVariant, botAi, botSeats, observe } = room.settings;
      // A room started before the start named its entry keeps only the game and variant: the entry is the legend
      // one those name, so 한 판 더 passes the start's entry check as the first start did (PLAY-9, GAMES-23).
      const entry =
        room.settings.entry ??
        (matchVariant === undefined
          ? undefined
          : GAMES.find((legend) => legend.engine === game && legend.variant === matchVariant)?.id);
      practice.backToLobby(seat);
      // An AI choice was an admin's at the first start, so the replay keeps it without asking again.
      practice.start(
        seat,
        {
          ...(game !== undefined && { game }),
          difficulty: toGameLevel(difficulty) ?? difficulty,
          ...(matchVariant !== undefined && { matchVariant }),
          ...(entry !== undefined && { entry }),
          ...(botAi !== undefined && { botAi }),
          ...(botSeats !== undefined && { bots: botSeats }),
          ...(observe && { observe }),
        },
        botAi !== undefined || (botSeats ?? []).some(isAiBot) || observe === true,
      );
    },

    /** 다른 게임 연습하기: back to the picker; the practice computers leave. */
    backToLobby(seat: Seat): void {
      const room = modeRoom(seat.room);
      matches.rematch(seat);
      clearBots(room, hostOf(room, seat));
    },

    /** Forgets the seats a finished room filled, after a rematch put it back in the lobby. */
    clear(seat: Seat): void {
      const room = modeRoom(seat.room);
      clearBots(room, hostOf(room, seat));
    },
  };
  return practice;
}

export type Practice = ReturnType<typeof createPractice>;
