import type { RoomView } from '@archive/contracts';

/**
 * A view of a table game in play for the shell page (`?play-sample`): five seats, a public turn of the
 * second seat with 27 s left, so the countdown, the standings and the warning all have something to show.
 */
export function sampleView(): RoomView {
  const names = ['나', '민지', '도윤', '서아', '하준'];
  const serverTime = 1_000_000;
  return {
    code: '123456',
    openLobby: true,
    mode: 'casual',
    stage: 'question',
    settings: {
      title: '금요 게임방',
      game: 'draw-limit',
      games: ['draw-limit'],
      difficulty: 'normal',
      rounds: 3,
      capacity: 16,
      startingPieces: 1,
    },
    hostId: 'p1',
    selfId: 'p1',
    gameId: 'draw-limit',
    playing: true,
    players: names.map((name, index) => ({
      id: `p${String(index + 1)}`,
      name,
      slot: index + 1,
      bot: index > 2,
      playing: true,
      score: 10 - index,
      gameScores: [10 - index],
      totalScore: 10 - index,
      submitted: false,
      pieces: 1,
      pieceReserved: false,
      pieceBonus: 0,
      piecesEarned: 0,
    })),
    serverTime,
    round: 1,
    roundLimit: 3,
    gameIndex: 0,
    matchId: 'sample',
    startedAt: serverTime - 40_000,
    pieceTarget: null,
    submitted: false,
    choice: null,
    feedback: null,
    match: {
      title: 'HIT, STAY',
      phase: 'play',
      turn: 't-2',
      round: 2,
      dueAt: serverTime + 27_000,
      table: { activeId: 'p2', dueAt: serverTime + 27_000 },
    },
  };
}
