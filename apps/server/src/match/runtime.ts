import {
  type AnyEngine,
  BROADCAST_ROUNDS,
  DEFAULT_GAME_LEVEL,
  GAME_BY_ID,
  GAMES,
  GAME_LEVEL_IDS,
  type GameLevel,
  PIECE_BONUS,
  PIECE_REWARDS,
  type SeatInfo,
  type Step,
  isRejection,
  stepBotLevel,
  toGameLevel,
} from '@archive/engine';
import {
  AI_GAMES,
  type ClientMessage,
  type PlayerView,
  type RoomView,
  type ServerMessage,
  payloadKey,
} from '@archive/contracts';
import {
  type Player,
  type Room,
  type RoomSettings,
  type Seat,
  type Store,
  lobbyView,
  matchSettings,
  need,
} from '../rooms/index.ts';
import type { Handlers } from '../ws/index.ts';
import { type AiTurnDeps, aiChoiceOf, createAiTurns } from './ai-turns.ts';
import type { TimerClock } from './clock.ts';
import { type DecisionClient, missingKeyClient } from './decisions.ts';
import { isPorted } from './engines.ts';
import {
  type MatchResult,
  type MatchRoom,
  type RoomMatch,
  WORD_GAME,
  dealtWords,
  pointsOf,
  resultOf,
  wordDealsOf,
  withWordDeal,
} from './model.ts';
import { type RoomTimers, createRoomTimers } from './timers.ts';

// Starting a game from the lobby, applying seat actions and advancing the engine from the room's one
// timer, ported from the legacy `startGame`, `finishMatch`, `nextRound` and `returnToLobby`
// (server.mjs). Bots and countdowns live in the engines and move when `advance` runs (ARCH-7, ARCH-8).

export interface MatchDeps {
  clock: TimerClock;
  store: Store;
  engines: ReadonlyMap<string, AnyEngine>;
  /** A uniform 32-bit integer for seeds and a random game level. */
  random(): number;
  /** A fresh match ID. */
  matchId(): string;
  /** Sends every viewer of the room its new view; called after timer-driven changes. */
  publish(room: Room): void;
  /** Where an AI seat's answers come from; without one every AI turn plays the built-in move (ARCH-14). */
  decisions?: DecisionClient;
  /** Tells the room's admins, and nobody else, that an AI turn fell back (ADMIN-4). */
  notifyAdmins?(room: Room, text: string): void;
  /** The options an AI seat picks from; the engine's legal options by default (a test seam, ADMIN-4). */
  aiOptions?: AiTurnDeps['options'];
  /** Test seam: the built-in `expert` move of an AI turn's fallback. */
  aiBuiltIn?: AiTurnDeps['builtIn'];
  timers?: RoomTimers;
  /**
   * Deals Hidden Word without the words of the room's previous five deals (GAMES-22). main.ts turns it on with the
   * current edition; the room remembers its deals either way, so a test or tool that leaves it off still records them.
   */
  excludeWordDeals?: boolean;
  /** The score edition a new Hidden Word match is dealt from; without it new matches play the original table (GAMES-16). */
  wordEdition?: string;
}

type Start = Pick<
  Extract<ClientMessage, { type: 'room.start' }>,
  'game' | 'difficulty' | 'matchVariant' | 'entry'
>;
type Act = Extract<ClientMessage, { type: 'game.act' }>;
type RoundRef = Extract<ClientMessage, { type: 'room.next' }>;
type Rejected = Extract<ServerMessage, { type: 'rejected' }>;

const HOST_ONLY = '방장만 진행할 수 있습니다.';
const NOT_PORTED = '아직 준비 중인 게임이에요.';
const ENTRY_MISMATCH = '고른 게임 항목에서 시작해 주세요.';
const NO_MATCH = '진행 중인 경기가 없어요.';
const NOT_CAST = '경기에 참가한 사람만 둘 수 있어요.';
const STALE = '이미 지난 차례예요. 새 화면을 확인해 주세요.';
const AI_ONLY_WALL_GO = 'AI 좌석은 벽바둑에서만 쓸 수 있어요. 좌석 난이도를 바꿔 주세요.';

/**
 * What a seat does for itself the moment its connection closes or its page is hidden, by game: the action the engine
 * reads as letting go (GAMES-28). The server applies it at its own clock, never at a time the client names.
 */
const ABSENCE_ACTIONS: Readonly<Record<string, unknown>> = Object.freeze({
  'hold-bid': { type: 'release' },
});

/** A game's score out of 100 with the reserved piece's bonus, capped at 100 (GAMES-3, GAMES-6). */
const gradeWithBonus = ({ score, pieceBonus }: Pick<Player, 'score' | 'pieceBonus'>): number =>
  Math.min(100, Math.round(score * 100) + pieceBonus);

export const gradeValue = (player: Player): number => gradeWithBonus(player);

/** One field of an engine state, read defensively: state types differ per game. */
const field = (state: unknown, key: string): unknown =>
  typeof state === 'object' && state !== null ? (state as Record<string, unknown>)[key] : undefined;
const text = (value: unknown, fallback: string | number): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : String(fallback);

/**
 * The key a client echoes in `game.act` and the server checks against: `<phase>/<round>/<turn>` of the
 * engine state (the legacy `matchTurn`). The view carries the same key, so the two cannot drift (PLAY-8).
 */
export const matchTurn = (state: unknown): string =>
  `${text(field(state, 'phase'), '')}/${text(field(state, 'round'), 0)}/${text(field(state, 'turn') ?? field(state, 'revision'), 0)}`;

/** The engine's view plus the turn key and round, as the legacy `runningMatch` sent it. */
const runningMatch = (engine: AnyEngine, state: unknown, viewer: number | 'spectator') => {
  const round = field(state, 'round');
  return {
    ...(engine.view(state, viewer) as object),
    turn: matchTurn(state),
    round: typeof round === 'number' ? round : 1,
    ...(Boolean(field(state, 'result')) && { phase: 'finished' }),
  };
};

type Json = Record<string, unknown>;
interface QuizContext {
  seat: Seat;
  message: Extract<
    ClientMessage,
    { type: 'game.answer' | 'game.draft' | 'room.reveal' | 'room.next' }
  >;
  reply(message: ServerMessage): void;
  publish(room: Room): void;
}

/**
 * The quiz games (Cube Count, Flags) keep their own round fields: the legacy room view carried them at its root
 * beside the puzzle, and the contract's `puzzle` is the puzzle alone. The room's stage stays `question` while the
 * quiz moves through its countdown and reveal, so the quiz's stage is what the screen reads.
 */
function quizView(whole: Json, players: readonly PlayerView[], cast: readonly string[]) {
  const seats = Array.isArray(whole.players) ? (whole.players as Json[]) : [];
  const { stage, feedback, ...rest } = whole;
  const { round, roundLimit, nextAt, answerUntil, lockedUntil, submitted, choice } = rest;
  const fields = {
    stage: stage === 'finished' ? undefined : stage,
    round,
    roundLimit,
    nextAt,
    answerUntil,
    lockedUntil,
    submitted,
    choice,
    flagTiebreak: rest.flagTiebreak,
    puzzle: rest.puzzle,
    feedback: feedback ?? undefined,
  };
  // A field the quiz does not set keeps the room's own.
  const own = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Partial<RoomView>;
  return {
    ...own,
    players: players.map((player) => {
      const slot = cast.indexOf(player.id) + 1;
      const seat = seats.find((entry) => entry.slot === slot);
      if (!seat) return player;
      const { submitted, solveRank, flagHits, flagRoundHits, flagTieHits } = seat;
      return {
        ...player,
        submitted: submitted as boolean,
        ...(solveRank !== undefined && { solveRank: solveRank as number | null }),
        ...(flagHits !== undefined && { flagHits: flagHits as number }),
        ...(flagRoundHits !== undefined && { flagRoundHits: flagRoundHits as number }),
        ...(flagTieHits !== undefined && { flagTieHits: flagTieHits as number }),
      };
    }),
  };
}

export function createMatches(deps: MatchDeps) {
  const { clock, store, engines } = deps;
  const timers = deps.timers ?? createRoomTimers(clock);

  const engineOf = (match: RoomMatch): AnyEngine => {
    const engine = engines.get(match.gameId);
    if (!engine) throw new Error(`no engine: ${match.gameId}`);
    return engine;
  };

  const castOf = (room: MatchRoom): Player[] =>
    room.match
      ? room.match.cast.flatMap((id) => room.players.find((player) => player.id === id) ?? [])
      : room.players;

  function touch(room: Room, now = clock.now()): void {
    room.updated = now;
    store.set(room);
  }

  /**
   * Plays an AI seat's actions in order through the engine's `act`, as a person's would be, then settles and
   * publishes. All or nothing: a refused action leaves the room as it was.
   */
  function playActions(room: MatchRoom, seat: number, actions: readonly unknown[]): boolean {
    const { match } = room;
    if (!match || room.stage !== 'question') return false;
    const engine = engineOf(match);
    const now = clock.now();
    let step: Step<unknown> | undefined;
    for (const action of actions) {
      const next = engine.act(step ? step.state : match.state, seat, action, now);
      if (isRejection(next)) return false;
      step = next;
    }
    if (!step) return false;
    apply(room, engine, step);
    touch(room, now);
    deps.publish(room);
    return true;
  }

  const aiTurns = createAiTurns({
    decisions: deps.decisions ?? missingKeyClient,
    clock,
    store,
    engines,
    turnKey: matchTurn,
    notify: (room, text) => {
      deps.notifyAdmins?.(room, text);
    },
    act: playActions,
    ...(deps.aiOptions && { options: deps.aiOptions }),
    ...(deps.aiBuiltIn && { builtIn: deps.aiBuiltIn }),
  });

  /** The legacy `openLobbyMatch` minus practice seats (T160): the settings for the host's choice. */
  function chosenSettings(room: Room, body: Start): RoomSettings {
    const game = body.game === undefined ? undefined : GAME_BY_ID.get(body.game);
    need(
      game,
      400,
      body.game === 'garden'
        ? '잔디 깔기는 양자택일에서 진행해 주세요.'
        : '게임을 하나 골라 주세요.',
    );
    const seats = room.players.length;
    const { matchVariant, entry } = body;
    // A legend entry on this game's engine seats its own field and starts only with its variant (GAMES-23).
    const legend =
      matchVariant === undefined
        ? undefined
        : GAMES.find((entry) => entry.engine === game.id && entry.variant === matchVariant);
    const field = legend ?? game;
    need(
      seats <= field.seats,
      409,
      `이 게임에는 최대 ${String(field.seats)}명이 참가할 수 있어요.`,
    );
    need(seats >= field.minSeats, 409, `이 게임에는 ${String(field.minSeats)}명 이상이 필요해요.`);
    if (matchVariant !== undefined) {
      need(
        legend !== undefined || (game.id === 'rect-sum' && matchVariant === 'exile'),
        400,
        '게임 진행 방식을 확인해 주세요.',
      );
      if (legend === undefined) {
        need(seats >= 2 && seats <= 3, 409, '네모 세기 유배지 매치에는 2~3명이 필요해요.');
      }
    }
    // The start names the catalogue entry it came from: a legend variant starts only from its own entry, so the season
    // 3 entry's request for it is refused, and a named entry never starts another entry's rules (GAMES-23).
    need(entry === undefined || entry === field.id, 400, ENTRY_MISMATCH);
    need(legend === undefined || entry === legend.id, 400, ENTRY_MISMATCH);
    const settings = matchSettings({ difficulty: body.difficulty });
    const next: RoomSettings = {
      ...room.settings,
      ...settings,
      rounds: BROADCAST_ROUNDS[game.id] ?? settings.rounds,
      games: [game.id],
      game: game.id,
    };
    if (matchVariant === undefined) delete next.matchVariant;
    else next.matchVariant = matchVariant;
    if (entry === undefined) delete next.entry;
    else next.entry = entry;
    return next;
  }

  /** Builds the engine state first, so a refused start leaves the room as it was. */
  function startGame(room: MatchRoom, settings: RoomSettings, now: number): void {
    const gameId = settings.games[room.gameIndex];
    const engine = gameId === undefined ? undefined : engines.get(gameId);
    need(gameId !== undefined && isPorted(engine), 409, NOT_PORTED);
    // A room read back from before the steps may hold easy, normal or hard; it plays steps 1, 3 and 5.
    const level: GameLevel =
      settings.difficulty === 'random'
        ? (GAME_LEVEL_IDS[deps.random() % GAME_LEVEL_IDS.length] ?? DEFAULT_GAME_LEVEL)
        : (toGameLevel(settings.difficulty) ?? DEFAULT_GAME_LEVEL);
    const seed = deps.random() >>> 0;
    const cast = room.players;
    // An AI seat plays Wall Go only; any other game refuses it before anything changes (ADMIN-2).
    const ai = cast.map((player) => aiChoiceOf(settings, player) !== undefined);
    need(
      !ai.includes(true) || (AI_GAMES as readonly string[]).includes(gameId),
      409,
      AI_ONLY_WALL_GO,
    );
    // A reserved piece is paid before the game is built, because a game may spend a player's pieces.
    const pieces = cast.map((player) => player.pieces - Number(player.pieceReserved));
    const seats: SeatInfo[] = cast.map(({ name, bot, botDifficulty }, index) => ({
      name,
      bot: Boolean(bot),
      ...(ai[index]
        ? { botDifficulty: 'expert' as const, ai: true }
        : botDifficulty && { botDifficulty }),
    }));
    const options = {
      difficulty: level,
      rounds: settings.rounds,
      botDifficulty: settings.botDifficulty ?? stepBotLevel(level),
      pieces,
      ...(settings.matchVariant !== undefined && { matchVariant: settings.matchVariant }),
      ...(deps.excludeWordDeals && gameId === WORD_GAME && { exclude: wordDealsOf(room).flat() }),
      ...(deps.wordEdition !== undefined && gameId === WORD_GAME && { edition: deps.wordEdition }),
    };
    const step = engine.create(options, seed, seats, now);
    // The history changes with the accepted deal and nothing else: a refused start threw above (GAMES-22).
    const history = wordDealsOf(room);
    const deal = dealtWords(gameId, step.state);
    room.wordDeals = deal ? withWordDeal(history, deal) : history;

    room.settings = settings;
    cast.forEach((player, index) => {
      player.pieceBonus = player.pieceReserved ? PIECE_BONUS : 0;
      player.pieces = pieces[index] ?? player.pieces;
      player.pieceReserved = false;
      player.piecesEarned = 0;
      player.score = 0;
      player.answer = null;
      player.feedback = null;
    });
    room.match = {
      id: deps.matchId(),
      gameId,
      version: engine.version,
      difficulty: level,
      seed,
      cast: cast.map((player) => player.id),
      state: step.state,
      deadline: step.deadline,
      startedAt: now,
      result: null,
    };
    room.round = 0;
    room.stage = 'question';
    settle(room, engine);
  }

  /** Lobby rooms pay what the game awards; a preset series pays its placement reward (GAMES-6). */
  function awardPieces(room: MatchRoom, earned: readonly number[] | undefined): void {
    const cast = castOf(room);
    const seatOf = (player: Player) => room.match?.cast.indexOf(player.id) ?? -1;
    if (room.openLobby) {
      for (const player of cast) {
        const count = earned?.[seatOf(player)];
        player.piecesEarned =
          count !== undefined && Number.isInteger(count) && count > 0 ? Math.min(count, 99) : 0;
        player.pieces += player.piecesEarned;
      }
      return;
    }
    const scores = cast.map(gradeValue);
    cast.forEach((player, index) => {
      const rank = scores.filter((score) => score > (scores[index] ?? 0)).length;
      player.piecesEarned = player.score > 0 ? (PIECE_REWARDS[rank] ?? 0) : 0;
      player.pieces += player.piecesEarned;
    });
  }

  function finish(room: MatchRoom, result: MatchResult): void {
    const { match } = room;
    if (!match) return;
    timers.clear(room.code);
    match.result = result;
    match.deadline = null;
    for (const player of castOf(room)) {
      const seat = match.cast.indexOf(player.id);
      const score = Math.min(1, Math.max(0, result.scores[seat] ?? 0));
      player.score = score;
      player.feedback = { points: score, message: result.messages?.[seat] ?? '경기 종료' };
    }
    awardPieces(room, result.pieces);
    room.stage = room.gameIndex + 1 < room.settings.games.length ? 'reveal' : 'finished';
  }

  /** Finishes a settled match, or keeps the room's one timer at the engine's next deadline. */
  function settle(room: MatchRoom, engine: AnyEngine): void {
    const { match } = room;
    if (!match) return;
    const result = resultOf(engine, match.state);
    if (result) finish(room, result);
    else {
      timers.arm(room.code, match.deadline, () => {
        fire(room.code);
      });
    }
    // An open AI turn is asked for once; a turn that moved on, or a match that ended, drops its request.
    aiTurns.check(room);
  }

  function apply(room: MatchRoom, engine: AnyEngine, step: Step<unknown>): void {
    if (!room.match) return;
    room.match.state = step.state;
    room.match.deadline = step.deadline;
    settle(room, engine);
  }

  /** The room's timer: the engine advances to now, bots and countdowns included. */
  function fire(code: string): void {
    const room = store.get(code) as MatchRoom | undefined;
    const match = room?.match;
    if (!room || !match || room.stage !== 'question') return;
    const engine = engineOf(match);
    const now = clock.now();
    apply(room, engine, engine.advance(match.state, now));
    touch(room, now);
    deps.publish(room);
  }

  function sameRound(room: MatchRoom, body: RoundRef): boolean {
    const matchId = room.match?.id;
    return (
      (body.matchId === matchId || (!room.openLobby && body.matchId === undefined)) &&
      body.round === room.round &&
      body.gameIndex === room.gameIndex
    );
  }

  function returnToLobby(room: MatchRoom): void {
    timers.clear(room.code);
    // A room saved before the history keeps the deal it is about to lose.
    room.wordDeals = wordDealsOf(room);
    room.stage = 'lobby';
    room.round = 0;
    room.gameIndex = 0;
    delete room.match;
    if (room.openLobby) {
      room.settings.games = [];
      delete room.settings.game;
      delete room.settings.matchVariant;
    }
    // Casual rooms keep the pieces earned so far; other rooms start again from the room setting.
    for (const player of room.players) {
      if (room.settings.mode !== 'casual') player.pieces = room.settings.startingPieces;
      player.score = 0;
      player.gameScores = [];
      player.pieceReserved = false;
      player.pieceBonus = 0;
      player.piecesEarned = 0;
      player.feedback = null;
      player.answer = null;
    }
  }

  const matches = {
    timers,

    /** The host starts the lobby's chosen game, or the preset series' current one (PLAY-3). */
    start({ room, self }: Seat, body: Start): void {
      need(room.hostId === self.id, 403, HOST_ONLY);
      need(room.stage === 'lobby', 409, '이미 게임이 시작됐습니다.');
      const settings = room.openLobby ? chosenSettings(room, body) : room.settings;
      for (const id of settings.games) {
        const game = GAME_BY_ID.get(id);
        if (!game) continue;
        need(
          room.players.length >= game.minSeats,
          409,
          `${game.name}에는 ${String(game.minSeats)}명 이상이 필요해요.`,
        );
      }
      const now = clock.now();
      startGame(room, settings, now);
      touch(room, now);
    },

    /**
     * Applies a seat's action. A refusal goes back to its author only (PLAY-8): the engine's reason,
     * or `stale_turn` for an action made on an earlier turn, which is never replayed.
     */
    act({ room, self }: Seat, message: Act): Rejected | null {
      const reject = (reason: string, code: Rejected['code']): Rejected => ({
        type: 'rejected',
        request: 'game.act',
        reason,
        ...(code && { code }),
      });
      const { match } = room as MatchRoom;
      if (!match || room.stage !== 'question') return reject(NO_MATCH, 'unavailable_move');
      const seat = match.cast.indexOf(self.id);
      if (seat < 0) return reject(NOT_CAST, 'unavailable_move');
      const engine = engineOf(match);
      if (
        (message.matchId !== undefined && message.matchId !== match.id) ||
        message.gameIndex !== room.gameIndex ||
        String(message.turn) !== matchTurn(match.state)
      )
        return reject(STALE, 'stale_turn');
      const now = clock.now();
      const step = engine.act(match.state, seat, message.action, now);
      if (isRejection(step)) return reject(step.reason, 'invalid_move');
      apply(room, engine, step);
      touch(room, now);
      return null;
    },

    /** The host moves a preset series on to its next game after a game's result. */
    next({ room, self }: Seat, body: RoundRef): void {
      need(room.hostId === self.id, 403, HOST_ONLY);
      need(
        room.stage === 'reveal' && sameRound(room, body),
        409,
        '현재 라운드가 채점된 후 진행할 수 있습니다.',
      );
      const players = room.players.map((player) => ({ ...player }));
      for (const player of room.players) {
        player.gameScores = [...player.gameScores, gradeValue(player)];
        player.score = 0;
      }
      room.gameIndex += 1;
      const now = clock.now();
      try {
        startGame(room, room.settings, now);
      } catch (error) {
        room.gameIndex -= 1;
        room.players.forEach((player, index) => Object.assign(player, players[index]));
        throw error;
      }
      touch(room, now);
    },

    /** After the result the host returns the same members to the same lobby (PLAY-3, GAMES-3). */
    rematch({ room, self }: Seat): void {
      need(room.hostId === self.id, 403, HOST_ONLY);
      need(room.stage === 'finished', 409, '게임을 끝낸 후 다시 시작할 수 있습니다.');
      returnToLobby(room);
      touch(room);
    },

    /**
     * A seat's connection closed or its page was hidden: a game with an absence action acts for the seat at the
     * server's `now` and the room is published. An action the engine refuses, such as a release with no hold, is dropped.
     */
    absent({ room, self }: Seat): void {
      const { match } = room as MatchRoom;
      if (!match || room.stage !== 'question') return;
      const action = ABSENCE_ACTIONS[match.gameId];
      const seat = match.cast.indexOf(self.id);
      if (action === undefined || seat < 0) return;
      const engine = engineOf(match);
      const now = clock.now();
      const step = engine.act(match.state, seat, action, now);
      if (isRejection(step)) return;
      apply(room, engine, step);
      touch(room, now);
      deps.publish(room);
    },

    /** A seated player leaves mid-match: the engine settles their seat. Call before `lobby.leave`. */
    leave({ room, self }: Seat): void {
      const { match } = room as MatchRoom;
      if (!match || room.stage !== 'question') return;
      const seat = match.cast.indexOf(self.id);
      if (seat < 0) return;
      const engine = engineOf(match);
      apply(room, engine, engine.leave(match.state, seat, clock.now()));
    },

    /** Re-arms a restored room's timer, for rooms read back at boot (ARCH-9). */
    resume(room: Room): void {
      const { match } = room as MatchRoom;
      room.wordDeals = wordDealsOf(room);
      if (match && room.stage === 'question') settle(room, engineOf(match));
    },

    /** Clears a removed room's timer. */
    remove(code: string): void {
      timers.clear(code);
      aiTurns.cancel(code);
    },

    /** The whole view for one seat: the lobby view plus the running game's (ARCH-8). */
    view({ room, self }: Seat): RoomView {
      const now = clock.now();
      const base = lobbyView(room, self, now);
      const { match } = room as MatchRoom;
      if (!match) return base;
      const seat = match.cast.indexOf(self.id);
      const playing = seat >= 0;
      const engine = engineOf(match);
      // While the match runs, the standings beside the table read its own points; the room's grade comes at the end.
      const live =
        room.stage === 'question' ? pointsOf(engine, match.state, match.cast.length) : null;
      const players = base.players.map((view) => {
        const index = match.cast.indexOf(view.id);
        const points = live?.[index];
        const grade = gradeWithBonus(view);
        return {
          ...view,
          playing: index >= 0,
          gameScores: [...view.gameScores, grade],
          totalScore: view.totalScore + grade,
          ...(points !== undefined && { matchPoints: points }),
        };
      });
      const key = payloadKey(match.gameId);
      const viewer = playing ? seat : 'spectator';
      const shown: RoomView = {
        ...base,
        gameId: match.gameId,
        gameDifficulty: match.difficulty,
        matchId: match.id,
        startedAt: match.startedAt,
        roundLimit: 1,
        playing,
        players,
        feedback: (self.feedback ?? null) as RoomView['feedback'],
      };
      // A quiz game's round fields replace the room's; every other game adds its own payload.
      if (key === 'puzzle') {
        return {
          ...shown,
          ...quizView(engine.view(match.state, viewer) as Json, players, match.cast),
        };
      }
      return {
        ...shown,
        [key]:
          key === 'match'
            ? runningMatch(engine, match.state, viewer)
            : engine.view(match.state, viewer),
      };
    },

    /** The hub's handlers for the match requests; each publishes the room it changed. */
    handlers(): Handlers {
      /** A quiz move goes to the engine as the action it reads; a refusal goes back to its author only (PLAY-8). */
      const quiz = (
        context: QuizContext,
        request: 'answer' | 'draft' | 'reveal' | 'next',
        value?: unknown,
      ): void => {
        const { seat, message } = context;
        const { match } = seat.room as MatchRoom;
        const ref = message as { matchId?: string; gameIndex: number; round: number };
        const rejected = matches.act(seat, {
          type: 'game.act',
          gameIndex: ref.gameIndex,
          ...(ref.matchId !== undefined && { matchId: ref.matchId }),
          turn: match ? matchTurn(match.state) : '',
          action: {
            type: request,
            request,
            round: ref.round,
            ...(value !== undefined && { value }),
          },
        });
        if (!rejected) {
          context.publish(seat.room);
          return;
        }
        context.reply({ ...rejected, request: message.type });
        if (rejected.code === 'stale_turn')
          context.reply({ type: 'view', view: matches.view(seat) });
      };
      return {
        'room.start': (context) => {
          matches.start(context.seat, context.message);
          context.publish(context.seat.room);
        },
        'game.act': (context) => {
          const { seat } = context;
          const rejected = matches.act(seat, context.message);
          if (!rejected) {
            context.publish(seat.room);
            return;
          }
          context.reply(rejected);
          if (rejected.code === 'stale_turn') {
            context.reply({ type: 'view', view: matches.view(seat) });
          }
        },
        // The quiz games' own moves: the seat's answer, the flag draft, the host's early grading and next round.
        'game.answer': (context) => {
          quiz(context, 'answer', context.message.value);
        },
        'game.draft': (context) => {
          quiz(context, 'draft', context.message.value);
        },
        'room.reveal': (context) => {
          quiz(context, 'reveal');
        },
        'room.next': (context) => {
          const { match } = context.seat.room as MatchRoom;
          if (match && payloadKey(match.gameId) === 'puzzle') {
            quiz(context, 'next');
            return;
          }
          matches.next(context.seat, context.message);
          context.publish(context.seat.room);
        },
        'room.rematch': (context) => {
          matches.rematch(context.seat);
          context.publish(context.seat.room);
        },
      };
    },
  };
  return matches;
}

export type Matches = ReturnType<typeof createMatches>;
