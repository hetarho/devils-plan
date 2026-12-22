import type { PlayerView, RoomView } from '@archive/contracts';
import { payloadKey } from '@archive/contracts';
import {
  DEFAULT_GAME_LEVEL,
  GAME_BY_ID,
  ROULETTE_ID,
  gameOrigin,
  hasSteps,
  toGameLevel,
} from '@archive/engine/display';
import { gameLevelLabel } from '../screens/screen-logic.ts';

// What the play shell shows of a room view, as plain data (DESIGN-7, PLAY-12): the heading row, the status
// strip's round, question, score and clock, and the standings that go to the game information.

/** The legacy wording: whole seconds, minutes once over two. */
export function clockText(seconds: number): string {
  return seconds >= 120
    ? `${String(Math.floor(seconds / 60))}분 ${String(seconds % 60).padStart(2, '0')}초 남음`
    : `${String(seconds)}초 남음`;
}

/** A personal retry lock reads as how long until the next answer. */
export const lockText = (seconds: number): string =>
  `${String(seconds)}초 뒤에 다시 답할 수 있어요`;

export { secondsLeft } from '../ui/deadline.ts';

export interface ClockModel {
  /** Milliseconds left as of the view; absent when no clock shows. */
  remaining: number | undefined;
  /** My own retry lock: only the player it applies to sees it (PLAY-12). */
  locked: boolean;
  /** The turn clock of the table, shown to every viewer, spectators included (PLAY-12). */
  publicTurn: boolean;
  /** The strip keeps the clock's room while it is not shown, so a turn change moves nothing. */
  reserve: boolean;
}

/** The turn a table game shows to everyone: who is on, and by when. Games read it from their own payload. */
export interface PublicTurn {
  activeId?: string | undefined;
  dueAt?: number | undefined;
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

/** The public turn of the game's own payload (`activeId`, `dueAt`), when it has one. */
export function publicTurn(view: RoomView): PublicTurn | null {
  const table =
    record(view.roulette) ??
    record(view.heavy) ??
    record(view.wall) ??
    record(record(view.match)?.table);
  if (!table) return null;
  const { activeId, dueAt } = table;
  return {
    activeId: typeof activeId === 'string' ? activeId : undefined,
    dueAt: typeof dueAt === 'number' ? dueAt : undefined,
  };
}

/**
 * The clock of a question stage: my lock first, then the answer limit, then a table's turn. A public turn
 * shows to everyone; the lock and a private step show to their player only.
 */
export function clockModel(view: RoomView, turn: PublicTurn | null = publicTurn(view)): ClockModel {
  const locked = view.lockedUntil !== undefined && view.lockedUntil > view.serverTime;
  const question = view.stage === 'question';
  const matchDue = view.match?.dueAt;
  const turnOn = Boolean(turn?.activeId);
  let deadline: number | undefined;
  if (question) {
    if (locked) deadline = view.lockedUntil;
    else if (turnOn && turn?.dueAt !== undefined) deadline = turn.dueAt;
    else if (matchDue !== undefined) deadline = matchDue;
    // Flags keep the answer limit out of the flash sequence: the clock starts when the board opens.
    else if (view.answerUntil !== undefined && view.puzzle?.phase !== 'observe') {
      deadline = view.answerUntil;
    }
  }
  return {
    remaining: deadline === undefined ? undefined : Math.max(0, deadline - view.serverTime),
    locked,
    publicTurn: turnOn && !locked && deadline !== undefined,
    reserve: question && !locked && (turn !== null || view.match !== undefined),
  };
}

export interface StatusModel {
  heading: string;
  origin: string;
  settings: string;
  round: string;
  question: string;
  score: string;
  /** The score names this game's points and the total of the series, so its place is longer. */
  series: boolean;
  finished: boolean;
  spectator: boolean;
  /** The room's cumulative score, put in the game information when the table shows the match score. */
  roomScore: string;
  /** The game and the applied step the game information lists read-only; absent before a game is chosen (GAMES-21). */
  levelInfo: LevelInfo | undefined;
}

export interface LevelInfo {
  gameId: string;
  level: string;
  variant?: string;
}

/** The game the room plays as the viewer names it: a legend entry the start came from, else the engine's game (GAMES-23). */
export function playedGame(view: RoomView) {
  const entry = view.settings.entry === undefined ? undefined : GAME_BY_ID.get(view.settings.entry);
  if (entry?.bundle === 'legend') return entry;
  return view.gameId === undefined ? undefined : GAME_BY_ID.get(view.gameId);
}

/** A legend game's own progress for the round slot; empty before its match payload arrives (GAMES-23). */
function legendRound(view: RoomView, id: string): string {
  const table = record(view.match?.table);
  const num = (key: string): number | undefined => {
    const value = table?.[key];
    return typeof value === 'number' ? value : undefined;
  };
  if (id === 'boundary-classic') return '한 판';
  if (id === 'hold-bid') {
    const n = num('auction');
    return n && n > 0 ? `경매 ${String(n)} / ${String(num('auctions') ?? 19)}` : '';
  }
  const n = num('round');
  const total = id === 'hi-lo' ? (num('rounds') ?? 10) : num('rounds');
  return n && n > 0 && total !== undefined ? `${String(n)}라운드 / ${String(total)}` : '';
}

export function playerOf(view: RoomView): PlayerView | undefined {
  return view.players.find((player) => player.id === view.selfId);
}

function roundLabel(view: RoomView, finished: boolean): string {
  if (finished) return `게임 ${String(view.settings.games.length)}개 완료`;
  const played = playedGame(view);
  if (played?.bundle === 'legend') return legendRound(view, played.id);
  if (view.flagTiebreak) return '만국기 동점 결정전';
  if (view.gameId === 'cube-count') return '큐브 세기';
  if (view.gameId === ROULETTE_ID) {
    const roulette = record(view.roulette);
    if (typeof roulette?.round === 'number' && typeof roulette.turn === 'number') {
      return `${String(roulette.round)}라운드 · ${String(Math.floor(roulette.turn))}번째 턴`;
    }
  }
  const limit = view.openLobby ? 3 : (view.roundLimit ?? 0);
  return `${String(view.round + 1)}라운드 / ${String(limit)}`;
}

function questionLabel(view: RoomView, finished: boolean): string {
  if (finished) return '순위';
  const key = view.gameId === undefined ? 'match' : payloadKey(view.gameId);
  if (key === 'gomoku') return '오목 대국';
  if (key === 'wall') return '영역 대결';
  if (key === 'heavy') return '받침대 대결';
  if (key === 'match') return '경기 현황';
  return view.puzzle?.prompt ?? '';
}

const inSeries = (view: RoomView, finished: boolean): boolean =>
  !finished && view.settings.games.length > 1;

function scoreLabel(view: RoomView, finished: boolean): string {
  const me = playerOf(view);
  if (!view.playing || !me) return '';
  if (inSeries(view, finished)) {
    return `현재 ${String(me.gameScores[view.gameIndex] ?? 0)}점 · 합계 ${String(me.totalScore)}점`;
  }
  return `${String(me.flagHits ?? me.totalScore)}점`;
}

/** The text of the heading row and the status strip. `tableShowsScore`: a live table already shows the match score (PLAY-10). */
export function statusModel(view: RoomView, tableShowsScore = false): StatusModel {
  const finished = view.stage === 'finished';
  const game = playedGame(view);
  const me = playerOf(view);
  const level = view.gameDifficulty ?? view.settings.difficulty;
  const steps = view.gameId === undefined || hasSteps(view.gameId);
  const levelPart = [`게임 난이도 ${steps ? gameLevelLabel(level) : '-'}`];
  // An older name shows its step, a level drawn at random its range, and anything else the default step.
  const shown = level === 'random' ? level : (toGameLevel(level) ?? DEFAULT_GAME_LEVEL);
  return {
    heading: finished ? '최종 결과' : (game?.name ?? view.settings.title),
    origin: finished || !game ? '' : gameOrigin(game),
    settings: [view.settings.title, finished ? '' : levelPart.join(' · ')]
      .filter(Boolean)
      .join(' · '),
    round: roundLabel(view, finished),
    question: questionLabel(view, finished),
    score: tableShowsScore ? '' : scoreLabel(view, finished),
    series: inSeries(view, finished),
    finished,
    spectator: !view.playing,
    roomScore: tableShowsScore && me ? `${String(me.totalScore)}점` : '',
    levelInfo:
      view.gameId === undefined || finished
        ? undefined
        : {
            gameId: view.gameId,
            level: shown,
            ...(view.settings.matchVariant ? { variant: view.settings.matchVariant } : {}),
          },
  };
}

export interface StandingRow {
  id: string;
  rank: number;
  name: string;
  score: number;
  me: boolean;
}

/** The legend card games whose standing is read on the table while they are played. */
const TABLE_STANDINGS: ReadonlySet<string> = new Set(['hi-lo', 'lone-number', 'hold-bid']);

/**
 * The seats by score, equal scores sharing a rank (competition ranking). While a match that keeps running points
 * is played, the score is its own points; the room's total is settled only when the match ends (PLAY-10).
 */
export function standings(view: RoomView): StandingRow[] {
  // These tables show their own standing (chips, points and 표식, who is still in); a list by score would read
  // 0 for every seat beside them until the match is settled (GAMES-23).
  if (view.stage === 'question' && TABLE_STANDINGS.has(view.gameId ?? '')) return [];
  const seated = view.players.filter((player) => player.playing);
  const live = seated.length > 0 && seated.every((player) => player.matchPoints !== undefined);
  const score = (player: PlayerView): number =>
    live ? (player.matchPoints ?? 0) : player.totalScore;
  const sorted = [...seated].sort((a, b) => score(b) - score(a) || a.slot - b.slot);
  return sorted.map((player) => {
    const first = sorted.findIndex((other) => score(other) === score(player));
    return {
      id: player.id,
      rank: first + 1,
      name: player.name,
      score: score(player),
      me: player.id === view.selfId,
    };
  });
}
