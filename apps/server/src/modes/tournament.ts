import {
  type AnyEngine,
  GAME_BY_ID,
  type SeatLimits,
  type TournamentState,
  type Zone,
  TOURNAMENT_MAX,
  TOURNAMENT_MIN,
  TRIAL_REWARD,
  canTryTrial,
  createTournament,
  dropPlayer,
  settleStage,
  startTrial,
  tournamentView,
  useToken,
} from '@archive/engine';
import type { RoomView } from '@archive/contracts';
import type { Matches, MatchResult } from '../match/index.ts';
import { resultOf } from '../match/index.ts';
import { type Player, type Room, type Seat, type Store, need } from '../rooms/index.ts';
import { type ModeRoom, modeRoom } from './model.ts';

// A tournament room: the day order, cuts, exile, alliance token, hidden trial and final come from
// `tournament.ts` in the engine; this drives it over the room's matches (PLAY-7, GAMES-6). Ported from
// the legacy `startTournament`, `beginStage`, `settleTournament` and `settleToken` (server.mjs).

/** How long a person holding the alliance token has to choose before the default applies. */
export const TOKEN_WAIT_MS = 60_000;
/** The most advances a table of computers is played out for before it is left to the room timer. */
const SIMULATION_STEPS = 90_000;

/** The room settings carry the stage's stakes for the view, beside the rest of the settings. */
type StakedSettings = Room['settings'] & { stakes?: unknown };

const HOST_ONLY = '방장만 진행할 수 있어요.';

export type TournamentStep =
  | { kind: 'token'; target: string | null }
  | { kind: 'trial' }
  | { kind: 'begin' }
  | { kind: 'settle' };

/** What one finished stage reports to the tournament. */
interface Outcome {
  ranking: string[];
  passed: boolean;
  zones?: Record<string, Zone>;
  notes: Record<string, string>;
  simulated: boolean;
}

export interface TournamentDeps {
  clock: { now(): number };
  store: Store;
  matches: Matches;
  engines: ReadonlyMap<string, AnyEngine>;
  /** Sends every viewer of the room its new view; called after a timer-driven change. */
  publish(room: Room): void;
}

/** The seats a game fits, by game id, with the exile Rectangle Count as its own entry. */
const tournamentSeats: SeatLimits = {
  ...Object.fromEntries(
    [...GAME_BY_ID.values()].map((game) => [game.id, { min: game.minSeats, max: game.seats }]),
  ),
  'rect-sum:exile': { min: 2, max: 3 },
};

const isZone = (value: unknown): value is Zone =>
  value === 'life' || value === 'jail' || value === 'out';

/** An engine's result reads by seat index; the tournament reads by player ID. */
function outcomeOf(result: MatchResult, cast: readonly string[], simulated: boolean): Outcome {
  const extra = result as MatchResult & { ranking?: unknown; zones?: unknown };
  const idOf = (seat: unknown): string | undefined =>
    typeof seat === 'number' && Number.isInteger(seat) ? cast[seat] : undefined;
  const listed = Array.isArray(extra.ranking)
    ? extra.ranking.flatMap((seat: unknown) => idOf(seat) ?? [])
    : [];
  const rest = cast
    .map((id, seat) => ({ id, score: result.scores[seat] ?? 0 }))
    .filter(({ id }) => !listed.includes(id))
    .sort((a, b) => b.score - a.score)
    .map(({ id }) => id);
  const zones: Record<string, Zone> = {};
  if (typeof extra.zones === 'object' && extra.zones !== null) {
    for (const [seat, zone] of Object.entries(extra.zones)) {
      const id = idOf(Number(seat));
      if (id !== undefined && isZone(zone)) zones[id] = zone;
    }
  }
  return {
    ranking: [...new Set([...listed, ...rest])],
    passed: result.scores.some((score) => score >= 1),
    ...(Object.keys(zones).length > 0 && { zones }),
    notes: Object.fromEntries(cast.map((id, seat) => [id, result.messages?.[seat] ?? '경기 종료'])),
    simulated,
  };
}

export function createTournaments(deps: TournamentDeps) {
  const { clock, store, matches, engines } = deps;
  const { timers } = matches;

  function touch(room: Room, now = clock.now()): void {
    room.updated = now;
    store.set(room);
  }

  const tournamentOf = (room: ModeRoom): TournamentState => {
    need(room.tournament, 409, '진행 중인 토너먼트가 없어요.');
    return room.tournament;
  };

  /** Drops the finished game from the room: scores, reservations and bonuses clear (GAMES-6). */
  function clearMatch(room: ModeRoom): void {
    timers.clear(room.code);
    delete room.match;
    room.round = 0;
    room.gameIndex = 0;
    room.settings.games = [];
    delete room.settings.game;
    delete room.settings.matchVariant;
    delete room.settings.entry;
    delete (room.settings as StakedSettings).stakes;
    for (const player of room.players) {
      player.score = 0;
      player.gameScores = [];
      player.pieceReserved = false;
      player.pieceBonus = 0;
      player.piecesEarned = 0;
      player.feedback = null;
      player.answer = null;
    }
  }

  /** A computer holder decides at once. A person gets a minute before the best-placed prison player is moved. */
  function settleToken(room: ModeRoom, now: number): void {
    const token = room.tournament?.token;
    if (!room.tournament || !token) return;
    const holder = room.players.find((player) => player.id === token.holder);
    if (holder && !holder.bot && room.tokenDueAt !== undefined && now < room.tokenDueAt) return;
    const target = holder?.bot || token.required ? (token.candidates[0] ?? null) : null;
    if (!useToken(room.tournament, token.holder, target)) {
      useToken(room.tournament, token.holder, token.candidates[0] ?? null);
    }
    delete room.tokenDueAt;
  }

  /** While a person may still choose, the room's one timer waits for the end of their minute. */
  function armToken(room: ModeRoom): void {
    if (room.stage !== 'interlude') return;
    if (room.tokenDueAt === undefined) {
      timers.clear(room.code);
      return;
    }
    timers.arm(room.code, room.tokenDueAt, () => {
      const current = store.get(room.code);
      const due = current ? modeRoom(current) : undefined;
      if (due?.stage !== 'interlude') return;
      const now = clock.now();
      settleToken(due, now);
      touch(due, now);
      armToken(due);
      deps.publish(due);
    });
  }

  function enterInterlude(room: ModeRoom, now: number): void {
    clearMatch(room);
    room.stage = 'interlude';
    const { token } = tournamentOf(room);
    if (token) room.tokenDueAt = now + TOKEN_WAIT_MS;
    else delete room.tokenDueAt;
    settleToken(room, now);
    armToken(room);
  }

  function settle(room: ModeRoom, outcome: Outcome, now: number): void {
    const game = tournamentOf(room);
    const { stage } = game;
    need(stage, 409, '진행할 매치가 없어요.');
    const entry = settleStage(game, outcome.ranking, {
      passed: stage.kind === 'trial' && outcome.passed,
      ...(outcome.zones && { zones: outcome.zones }),
    });
    // The trial itself pays its reward when the challenger takes pieces. Any other choice still earns them here.
    const winner =
      stage.kind === 'trial' &&
      outcome.passed &&
      room.players.find((player) => player.id === stage.participants[0]);
    if (winner && !(winner.piecesEarned > 0)) winner.pieces += TRIAL_REWARD;
    room.lastResult = { ...entry, notes: outcome.notes, simulated: outcome.simulated };
    for (const id of room.tournamentLeft?.splice(0) ?? []) dropPlayer(game, id);
    enterInterlude(room, now);
  }

  /** Plays a table of computers out on a copy of the match, or null when the engine will not finish. */
  function playOut(room: ModeRoom, now: number): Outcome | null {
    const { match } = room;
    const engine = match && engines.get(match.gameId);
    if (!match || !engine) return null;
    let state = structuredClone(match.state);
    let deadline = match.deadline;
    let time = now;
    for (let step = 0; step < SIMULATION_STEPS; step += 1) {
      const result = resultOf(engine, state);
      if (result) return outcomeOf(result, match.cast, true);
      if (deadline === null) return null;
      time = Math.max(time, deadline);
      ({ state, deadline } = engine.advance(state, time));
    }
    return null;
  }

  function beginStage(room: ModeRoom, now: number): void {
    const game = tournamentOf(room);
    const { stage } = game;
    need(
      stage,
      409,
      game.token ? '연맹의 징표 선택을 기다리는 중이에요.' : '진행할 매치가 없어요.',
    );
    const host = room.players.find((player) => player.id === room.hostId);
    need(host, 409, '진행할 매치가 없어요.');
    // The match runtime seats the room's players, so it sees only this stage's table; everyone else watches.
    const everyone = room.players;
    room.players = everyone.filter((player) => stage.participants.includes(player.id));
    room.stage = 'lobby';
    try {
      matches.start(
        { room, self: host },
        {
          game: stage.gameId,
          difficulty: 'normal',
          ...(stage.variant !== undefined && { matchVariant: stage.variant }),
        },
      );
    } catch (error) {
      room.stage = 'interlude';
      throw error;
    } finally {
      room.players = everyone;
    }
    if (stage.stakes) (room.settings as StakedSettings).stakes = stage.stakes;
    touch(room, now);
    // A table of computers is played out and settled at once so nobody waits on it.
    const table = room.players.filter((player) => room.match?.cast.includes(player.id));
    if (table.every((player) => player.bot)) {
      const outcome = playOut(room, now);
      if (outcome) {
        settle(room, outcome, now);
        touch(room, now);
      }
    }
  }

  const tournaments = {
    /** The host opens the tournament with everyone in the lobby (PLAY-7). */
    start({ room: plain, self }: Seat): void {
      const room = modeRoom(plain);
      need(room.hostId === self.id, 403, HOST_ONLY);
      need(room.stage === 'lobby', 409, '이미 토너먼트가 시작됐어요.');
      need(
        room.players.length >= TOURNAMENT_MIN,
        409,
        `토너먼트에는 ${String(TOURNAMENT_MIN)}명 이상이 필요해요. 빈자리에 봇을 추가할 수 있어요.`,
      );
      need(
        room.players.length <= TOURNAMENT_MAX,
        409,
        `토너먼트에는 최대 ${String(TOURNAMENT_MAX)}명이 참가할 수 있어요.`,
      );
      const now = clock.now();
      room.tournament = createTournament(
        room.players.map((player) => player.id),
        { seats: tournamentSeats },
      );
      room.tournamentLeft = [];
      delete room.lastResult;
      for (const player of room.players) player.pieces = room.settings.startingPieces;
      enterInterlude(room, now);
      touch(room, now);
    },

    /** The token holder's choice, a challenger's trial, and the host's begin and settle. */
    step({ room: plain, self }: Seat, step: TournamentStep): void {
      const room = modeRoom(plain);
      const game = tournamentOf(room);
      const now = clock.now();
      if (step.kind === 'token') {
        need(
          room.stage === 'interlude' && game.token?.holder === self.id,
          409,
          '지금은 연맹의 징표를 쓸 수 없어요.',
        );
        const { required } = game.token;
        need(
          useToken(game, self.id, step.target),
          409,
          required && step.target === null
            ? '감옥 매치 정원 때문에 이번에는 한 명을 꼭 데려와야 해요.'
            : '감옥동으로 갈 참가자 중에서 골라 주세요.',
        );
        delete room.tokenDueAt;
        armToken(room);
      } else if (step.kind === 'trial') {
        need(room.stage === 'interlude', 409, '지금은 신의 시험에 도전할 수 없어요.');
        const before = structuredClone(game);
        need(startTrial(game, self.id), 409, '지금은 신의 시험에 도전할 수 없어요.');
        try {
          beginStage(room, now);
        } catch (error) {
          room.tournament = before;
          throw error;
        }
      } else {
        need(room.hostId === self.id, 403, HOST_ONLY);
        if (step.kind === 'begin') {
          need(
            room.stage === 'interlude' && game.phase !== 'done',
            409,
            '지금은 매치를 시작할 수 없어요.',
          );
          beginStage(room, now);
        } else {
          const { match } = room;
          need(
            room.stage === 'finished' && game.stage && match?.result,
            409,
            '매치가 끝난 뒤에 결과를 확정할 수 있어요.',
          );
          settle(room, outcomeOf(match.result, match.cast, false), now);
        }
      }
      touch(room, now);
    },

    /**
     * A seated player leaves. A player at the table of a match in play leaves the tournament once it
     * settles; anyone else, or any player between matches, leaves it now. Call before `lobby.leave`.
     */
    leave({ room: plain, self }: Seat): void {
      const room = modeRoom(plain);
      const game = room.tournament;
      if (!game) return;
      const seated = !room.match || room.match.cast.includes(self.id);
      if (room.stage === 'interlude' || !seated) {
        dropPlayer(game, self.id);
        if (room.stage === 'interlude') enterInterlude(room, clock.now());
      } else (room.tournamentLeft ??= []).push(self.id);
    },

    /** Re-arms a restored room's token wait, for rooms read back at boot (ARCH-9). */
    resume(room: ModeRoom): void {
      armToken(room);
    },

    /** Forgets the tournament once the room is back in its lobby. */
    reset(room: ModeRoom): void {
      delete room.tournament;
      delete room.tournamentLeft;
      delete room.lastResult;
      delete room.tokenDueAt;
    },

    /** The tournament as one seat sees it (PLAY-7). */
    view(room: ModeRoom, self: Player): RoomView['tournament'] {
      const { tournament: game } = room;
      if (!game) return undefined;
      return {
        ...tournamentView(game),
        canTryTrial: canTryTrial(game, self.id),
        ...(room.tokenDueAt !== undefined && { tokenDueAt: room.tokenDueAt }),
        ...(room.lastResult !== undefined && { lastResult: room.lastResult }),
        // The engine's interfaces carry no index signature, which the loose contract objects expect.
      } as RoomView['tournament'];
    },
  };
  return tournaments;
}

export type Tournaments = ReturnType<typeof createTournaments>;
