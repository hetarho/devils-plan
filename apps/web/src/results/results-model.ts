import type { PlayerView, RoomView } from '@archive/contracts';
import {
  DEFAULT_GAME_LEVEL,
  GAME_BY_ID,
  GAME_LEVEL_IDS,
  LEVEL_LABELS,
  toGameLevel,
} from '@archive/engine/display';
import type { GameLevel } from '@archive/engine/display';
import { aiLabel, seatName } from '../screens/screen-logic.ts';

// What the final result sheet and its actions show of a finished game, as plain data (PLAY-9, PLAY-10,
// PLAY-11): the winner line, the standings first, and the buttons that move the room on.

export interface ResultRow {
  id: string;
  rank: number;
  /** "1위 · name", as the legacy sheet reads it. */
  label: string;
  /** The row's score in the room's scoring units. */
  score: string;
  me: boolean;
  /** The tie-break line, such as a Flags tiebreak score. */
  tie: string;
  /** Pieces held (or won) after the game. */
  pieces: string;
  /** Per-game scores of a room that played several games. */
  perGame: { name: string; score: string }[];
}

export interface ResultModel {
  winner: string;
  rows: ResultRow[];
}

interface HeavySeat {
  id: string;
  name: string;
  penalty: number;
  departed: boolean;
}
interface HeavyResult {
  seats: HeavySeat[];
  winners: string[];
  ranking: string[];
  pieces: Record<string, number>;
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

/** Heavy 13's settled result when the view carries one; its ranking is the table's, not the score total's. */
export function heavyResult(heavy: unknown): HeavyResult | null {
  const table = record(heavy);
  const result = record(table?.result);
  if (!table || !result || !Array.isArray(table.seats)) return null;
  const { winners, ranking } = result;
  if (!Array.isArray(winners) || !Array.isArray(ranking)) return null;
  const seats: HeavySeat[] = [];
  for (const entry of table.seats as unknown[]) {
    const seat = record(entry);
    if (!seat || typeof seat.id !== 'string') return null;
    seats.push({
      id: seat.id,
      name: typeof seat.name === 'string' ? seat.name : '',
      penalty: typeof seat.penalty === 'number' ? seat.penalty : 0,
      departed: seat.departed === true,
    });
  }
  return {
    seats,
    winners: winners.filter((id): id is string => typeof id === 'string'),
    ranking: ranking.filter((id): id is string => typeof id === 'string'),
    pieces: (record(result.pieces) ?? {}) as Record<string, number>,
  };
}

/** The score a seat is ranked by: the Flags hits when the game kept them, else the series total. */
const rankScore = (player: PlayerView): number => player.flagHits ?? player.totalScore;

const compare = (a: PlayerView, b: PlayerView): number =>
  rankScore(b) - rankScore(a) || (b.flagTieHits ?? 0) - (a.flagTieHits ?? 0);

/** A ranked seat's name: the viewer 나, an AI seat its AI label, any other bot 봇 (ADMIN-2). */
const rankName = (player: PlayerView, selfId: string): string => {
  const ai = aiLabel(player.botAi);
  return player.id === selfId
    ? `${player.name} (나)`
    : ai
      ? `${player.name} (${ai})`
      : seatName(player, selfId);
};

const nameOf = (view: RoomView, id: string, fallback = ''): string => {
  const player = view.players.find((entry) => entry.id === id);
  return player ? rankName(player, view.selfId) : fallback;
};

function heavyModel(view: RoomView, heavy: HeavyResult): ResultModel {
  const names = heavy.winners.map((id) =>
    nameOf(view, id, heavy.seats.find((seat) => seat.id === id)?.name ?? ''),
  );
  const rows = heavy.ranking.flatMap((id, index): ResultRow[] => {
    const seat = heavy.seats.find((entry) => entry.id === id);
    if (!seat) return [];
    const won = heavy.winners.includes(id);
    const won10 = heavy.pieces[id] ?? 0;
    return [
      {
        id,
        rank: won ? 1 : index + 1,
        label: `${String(won ? 1 : index + 1)}위 · ${nameOf(view, id, seat.name)}${seat.departed ? ' · 나감' : ''}`,
        score: `벌점 ${String(seat.penalty)}점`,
        me: id === view.selfId,
        tie: '',
        pieces: won10 ? `피스 +${String(won10)}` : '',
        perGame: [],
      },
    ];
  });
  return {
    winner: `${names.length === 1 ? '우승' : '공동 우승'} · ${names.join(', ')}`,
    rows,
  };
}

/** The finished game's winner line and standings: by score with competition ranks, equal scores sharing one. */
export function resultModel(view: RoomView): ResultModel {
  const heavy = heavyResult(view.heavy);
  if (heavy) return heavyModel(view, heavy);
  const seated = view.players.filter((player) => player.playing);
  const sorted = [...seated].sort(compare);
  const first = sorted[0];
  const winners = first ? sorted.filter((player) => compare(player, first) === 0) : [];
  const games = view.settings.games;
  const rows = sorted.map((player): ResultRow => {
    const rank = sorted.findIndex((other) => compare(other, player) === 0) + 1;
    return {
      id: player.id,
      rank,
      label: `${String(rank)}위 · ${rankName(player, view.selfId)}`,
      score: `${String(rankScore(player))}점`,
      me: player.id === view.selfId,
      tie: player.flagTieHits === undefined ? '' : `동점 결정전 ${String(player.flagTieHits)}점`,
      pieces: `보유 피스 ${String(player.pieces)}개`,
      perGame:
        games.length > 1
          ? games.map((id, index) => ({
              name: GAME_BY_ID.get(id)?.name ?? id,
              score: `${String(player.gameScores[index] ?? 0)}점`,
            }))
          : [],
    };
  });
  return {
    winner: winners.length
      ? `${winners.length > 1 ? '공동 우승' : '우승'} · ${winners.map((player) => rankName(player, view.selfId)).join(', ')}`
      : '',
    rows,
  };
}

/** The five steps the 한 판 더 choice lists, the same as the game picker (PLAY-9, GAMES-21). */
export const REPLAY_LEVELS = Object.freeze(
  GAME_LEVEL_IDS.map((id) => ({ id, label: LEVEL_LABELS[id] })),
);

/** The step preselected on 한 판 더: the one just played (an older name maps to its step), else step 3. */
export function replayDefault(view: Pick<RoomView, 'gameDifficulty' | 'settings'>): GameLevel {
  return (
    toGameLevel(view.gameDifficulty) ?? toGameLevel(view.settings.difficulty) ?? DEFAULT_GAME_LEVEL
  );
}

export interface EndActions {
  /** The host's "back to the lobby / play again" button; absent in a tournament. */
  rematch: string | null;
  /** The host's 한 판 더 choice, in practice only. */
  replay: boolean;
  /** The host's "결과 확정하고 계속" in a tournament. */
  settle: boolean;
  /** What a guest reads while the host decides. */
  wait: string;
}

/** The buttons a finished game offers (PLAY-9): casual and tournament results keep their actions. */
export function endActions(view: RoomView): EndActions {
  const host = view.hostId === view.selfId;
  const tournament = view.tournament !== undefined;
  const wait = tournament
    ? '방장이 결과를 확정하면 다음 단계로 넘어가요.'
    : view.openLobby
      ? '방장이 대기실로 돌아갈 때까지 기다려 주세요.'
      : '방장이 다시 게임을 열 수 있어요.';
  if (!host) return { rematch: null, replay: false, settle: false, wait };
  const practice = view.mode === 'practice';
  const rematch = tournament
    ? null
    : practice
      ? '다른 게임 연습하기'
      : view.openLobby
        ? '대기실로 돌아가기'
        : view.settings.capacity === 1
          ? '다시 연습'
          : '다시 대결';
  return { rematch, replay: practice, settle: tournament, wait: '' };
}
