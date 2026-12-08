import type { RoomSummary, RoomView } from '@archive/contracts';
import type { Player, Room } from './model.ts';

// The lobby part of the legacy `roomState` (server.mjs): the room as one seat sees it before a game
// runs. The match task adds the running game's fields.

/** The game the room plays next: the preset series' current entry, none in an open lobby. */
function currentGame(room: Room): string | undefined {
  return room.settings.games[room.gameIndex];
}

/** Which game index a piece reservation applies to now (GAMES-6); an open lobby has none yet. */
function pieceTarget(room: Room): number | null {
  if (room.openLobby) return null;
  return room.stage === 'lobby' ? 0 : null;
}

function playerView(player: Player): RoomView['players'][number] {
  return {
    id: player.id,
    name: player.name,
    slot: player.slot,
    bot: Boolean(player.bot),
    score: player.score,
    gameScores: player.gameScores,
    playing: true,
    ...(player.bot && { botDifficulty: player.botDifficulty ?? null }),
    ...(player.bot && player.botAi && { botAi: player.botAi }),
    pieces: player.pieces,
    pieceReserved: player.pieceReserved,
    pieceBonus: player.pieceBonus,
    piecesEarned: player.piecesEarned,
    totalScore: player.gameScores.reduce((sum, score) => sum + score, 0),
    submitted: player.answer !== null,
  };
}

export function lobbyView(room: Room, self: Player, now: number): RoomView {
  const gameId = currentGame(room);
  return {
    code: room.code,
    openLobby: room.openLobby,
    stage: room.stage,
    round: room.round,
    settings: { ...room.settings },
    gameIndex: room.gameIndex,
    ...(gameId !== undefined && { gameId }),
    pieceTarget: pieceTarget(room),
    serverTime: now,
    hostId: room.hostId,
    selfId: self.id,
    mode: room.settings.mode ?? (room.openLobby ? 'casual' : 'series'),
    playing: true,
    submitted: self.answer !== null,
    choice: self.answer,
    players: room.players.map(playerView),
    feedback: null,
  };
}

/** One row of the room list: title, occupancy and whether admission is open (PLAY-3). */
export function roomSummary(room: Room): RoomSummary {
  return {
    code: room.code,
    title: room.settings.title,
    stage: room.stage,
    players: room.players.length,
    capacity: room.settings.capacity,
    ...(room.settings.mode && { mode: room.settings.mode }),
  };
}
