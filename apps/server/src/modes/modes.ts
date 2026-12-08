import type { RoomView } from '@archive/contracts';
import { type Matches } from '../match/index.ts';
import { type Lobby, type Room, type Seat, type Store, need } from '../rooms/index.ts';
import type { Handlers } from '../ws/index.ts';
import { type ModeRoom, modeRoom } from './model.ts';
import { createPractice } from './practice.ts';
import { type TournamentDeps, createTournaments } from './tournament.ts';

// The three room modes over the match runtime: casual keeps the open lobby and its cumulative score,
// practice seats computers and offers 한 판 더, a tournament follows the engine's tournament rules
// (PLAY-7, PLAY-9, PLAY-10, GAMES-6). The hub registers `handlers()` over the match handlers.

export interface ModesDeps extends Omit<TournamentDeps, 'matches'> {
  lobby: Lobby;
  matches: Matches;
  store: Store;
}

const HOST_ONLY = '방장만 진행할 수 있습니다.';

/** Which game index a piece reservation applies to now (GAMES-6): only a preset series reserves. */
function pieceTarget(room: Room): number | null {
  if (room.openLobby) return null;
  if (room.stage === 'lobby') return 0;
  if (room.stage === 'reveal' && room.gameIndex + 1 < room.settings.games.length) {
    return room.gameIndex + 1;
  }
  return null;
}

export function createModes(deps: ModesDeps) {
  const { matches, store } = deps;
  const practice = createPractice({ lobby: deps.lobby, matches });
  const tournaments = createTournaments(deps);

  /** Back to the lobby: the room's mode forgets what its last game left (PLAY-9). */
  function rematch(seat: Seat): void {
    const room = modeRoom(seat.room);
    need(room.hostId === seat.self.id, 403, HOST_ONLY);
    // Between tournament matches there is no result to leave, but the host may still end the tournament.
    if (room.tournament && room.stage === 'interlude') room.stage = 'finished';
    try {
      matches.rematch(seat);
    } catch (error) {
      if (room.tournament && room.stage === 'finished' && !room.match) room.stage = 'interlude';
      throw error;
    }
    tournaments.reset(room);
    practice.clear(seat);
    store.set(room);
  }

  return {
    /** The room view: the lobby and match view plus the tournament and the piece target. */
    view(seat: Seat): RoomView {
      const room = modeRoom(seat.room);
      const tournament = tournaments.view(room, seat.self);
      return {
        ...matches.view(seat),
        pieceTarget: pieceTarget(room),
        ...(tournament && { tournament }),
      };
    },

    /** Re-arms the one timer of a room read back at boot: its match deadline or its token wait (ARCH-9). */
    resume(room: Room): void {
      matches.resume(room);
      tournaments.resume(modeRoom(room));
    },

    /** A seated player leaves: the tournament and the engine settle their seat before the lobby does. */
    leave(seat: Seat): void {
      tournaments.leave(seat);
      matches.leave(seat);
    },

    handlers(): Handlers {
      return {
        'room.start': (context) => {
          const { seat, message } = context;
          const { mode } = seat.room.settings;
          if (mode === 'tournament') {
            tournaments.start(seat);
          } else if (mode === 'practice') {
            practice.start(seat, message, context.admin);
          } else {
            matches.start(seat, message);
          }
          context.publish(seat.room);
        },
        'room.rematch': (context) => {
          rematch(context.seat);
          context.publish(context.seat.room);
        },
        'room.replay': (context) => {
          practice.replay(context.seat, context.message.difficulty);
          context.publish(context.seat.room);
        },
        'room.pieces': (context) => {
          const { seat, message } = context;
          const { room, self } = seat;
          const target = pieceTarget(room);
          need(
            target !== null && message.gameIndex === target,
            409,
            '지금은 피스 사용을 예약할 수 없어요.',
          );
          need(!message.use || self.pieces > 0, 409, '쓸 수 있는 피스가 없어요.');
          self.pieceReserved = message.use;
          store.set(room);
          context.publish(room);
        },
        'room.tournament': (context) => {
          tournaments.step(context.seat, context.message.step);
          context.publish(context.seat.room);
        },
      };
    },
  };
}

export type Modes = ReturnType<typeof createModes>;
export type { ModeRoom };
