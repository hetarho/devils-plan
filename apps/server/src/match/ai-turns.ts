import { AI_BOTS, AI_GAMES, type AiBot } from '@archive/contracts';
import {
  type AnyEngine,
  type WallGoAiOption,
  wallGoAiActor,
  wallGoAiOptions,
  wallGoBuiltInActions,
} from '@archive/engine';
import type { Player, RoomSettings, Store } from '../rooms/index.ts';
import type { Timer, TimerClock } from './clock.ts';
import type { DecisionClient, DecisionResult } from './decisions.ts';
import type { MatchRoom } from './model.ts';

// An AI seat's Wall Go turn: when it opens, ask the injected decision client for the options' probabilities and
// play the likeliest one through the same `act` path as a person. A missing key, a failed, unreadable or illegal
// answer, or no answer in time plays the built-in `expert` move for that turn and tells the room's admins
// (ADMIN-3, ADMIN-4, ARCH-14). Engines stay pure; this is the only place that waits on the network.

/** ADMIN-4: how long a turn waits for the decision API before the built-in move plays. */
export const AI_CONFIG = Object.freeze({ timeoutMs: 10_000 });

export const NOTICE_NO_KEY = 'AI 키 없음 — 기본 봇으로 둠';
export const NOTICE_FAILED = 'AI 응답 실패 — 기본 봇으로 둠';

/** GAMES-14 in a few lines for the model. Nothing in it is private. */
export const WALL_GO_RULES = [
  'You play Wall Go on a shared 7x7 grid. Cells are named a1 (top left) to g7 (bottom right); north is up.',
  'Each player places one pawn of either kind in seat order, then the other pawn in reverse order.',
  'A turn moves one pawn and builds one wall on an open edge of its destination.',
  'Square pawns advance one or two squares straight. Round pawns move one square, then may turn left or right for one more.',
  'Pawns cannot step through each other. A player may break one wall, along the chosen move.',
  "The board ends once walls separate every player's pawns. A player scores the cells of the territories their pawns stand in; ties go to the largest single territory.",
  'The board also ends when no pawn can move in any area that rivals still share; such an area scores for no one.',
  'Win by owning more territory than your rivals: wall off a large area for your pawns and keep your rivals out of it.',
].join('\n');

/** A seat's AI choice: its own, else the practice fill (ADMIN-2). Only a computer seat can hold one. */
export const aiChoiceOf = (settings: RoomSettings, player: Player): AiBot | undefined =>
  player.bot ? (player.botAi ?? settings.botAi) : undefined;

/** The highest-probability option whose id is listed; a tie keeps the options' order. */
export function bestOption(
  options: readonly WallGoAiOption[],
  ranking: readonly { id: string; probability: number }[],
): WallGoAiOption | undefined {
  const odds = new Map<string, number>();
  for (const { id, probability } of ranking) {
    if (Number.isFinite(probability))
      odds.set(id, Math.max(probability, odds.get(id) ?? -Infinity));
  }
  let best: WallGoAiOption | undefined;
  for (const option of options) {
    const chance = odds.get(option.id);
    if (chance !== undefined && (!best || chance > (odds.get(best.id) ?? -Infinity))) best = option;
  }
  return best;
}

interface Turn {
  /** The match, the seat and the turn: an answer for any other key is dropped. */
  key: string;
  seat: number;
}

interface Flight {
  key: string;
  options: readonly WallGoAiOption[];
  controller: AbortController;
  timer?: Timer;
}

export interface AiTurnDeps {
  decisions: DecisionClient;
  clock: TimerClock;
  /** Re-reads a room when an answer lands. */
  store: Pick<Store, 'get'>;
  engines: ReadonlyMap<string, AnyEngine>;
  /** The key of the engine state's current turn, as clients echo it (`matchTurn`). */
  turnKey: (state: unknown) => string;
  /** Tells the room's admins; nobody else hears of a fallback (ADMIN-4). */
  notify: (room: MatchRoom, text: string) => void;
  /**
   * Plays the actions as the seat through the engine's `act`, then settles and publishes the room. All or
   * nothing: returns false and leaves the room as it was when any action is refused.
   */
  act: (room: MatchRoom, seat: number, actions: readonly unknown[]) => boolean;
  log?: (...args: unknown[]) => void;
}

const isAiGame = (gameId: string): boolean => (AI_GAMES as readonly string[]).includes(gameId);

export function createAiTurns({
  decisions,
  clock,
  store,
  engines,
  turnKey,
  notify,
  act,
  log = console.error,
}: AiTurnDeps) {
  /** At most one request per room is in flight. */
  const flights = new Map<string, Flight>();
  type State = Parameters<typeof wallGoAiActor>[0];

  function openTurn(room: MatchRoom): Turn | null {
    const { match } = room;
    if (!match || room.stage !== 'question' || !isAiGame(match.gameId)) return null;
    const seat = wallGoAiActor(match.state as State);
    if (seat === null) return null;
    return { key: `${match.id}/${String(seat)}/${turnKey(match.state)}`, seat };
  }

  /** Drops the room's pending request: its answer, when it comes, is ignored. */
  function cancel(code: string): void {
    const flight = flights.get(code);
    if (!flight) return;
    flights.delete(code);
    if (flight.timer) clock.clearTimer(flight.timer);
    flight.controller.abort();
  }

  function play(room: MatchRoom, turn: Turn, flight: Flight, result: DecisionResult): void {
    const chosen = result.ok ? bestOption(flight.options, result.ranking) : undefined;
    if (chosen && act(room, turn.seat, chosen.actions)) return;
    // An answer that names no listed option, or one the engine refuses, is a failed answer.
    notify(room, !result.ok && result.reason === 'no-key' ? NOTICE_NO_KEY : NOTICE_FAILED);
    const { match } = room;
    if (match) act(room, turn.seat, wallGoBuiltInActions(match.state as State));
  }

  function land(code: string, flight: Flight, result: DecisionResult): void {
    // A turn that moved, a match that ended or restarted, or a request cancelled has no flight to land.
    if (flights.get(code) !== flight) return;
    cancel(code);
    try {
      const room = store.get(code) as MatchRoom | undefined;
      const turn = room && openTurn(room);
      if (room && turn?.key === flight.key) play(room, turn, flight, result);
    } catch (error) {
      log('ai turn failed', { room: code }, error);
    }
  }

  function ask(room: MatchRoom, turn: Turn): void {
    const { match } = room;
    const engine = match && engines.get(match.gameId);
    const player = match && room.players.find((entry) => entry.id === match.cast[turn.seat]);
    if (!match || !engine || !player) return;
    const options = wallGoAiOptions(match.state as State);
    const flight: Flight = { key: turn.key, options, controller: new AbortController() };
    flights.set(room.code, flight);
    flight.timer = clock.setTimer(clock.now() + AI_CONFIG.timeoutMs, () => {
      flight.controller.abort();
      land(room.code, flight, { ok: false, reason: 'failed' });
    });
    const model = AI_BOTS.find((bot) => bot.id === aiChoiceOf(room.settings, player))?.model;
    // Only this seat's own view goes out: the rules, what the seat sees and the options it may pick.
    const context = `${WALL_GO_RULES}\n\nIt is your turn; \`activeId\` in your view is your seat id.\nYour view: ${JSON.stringify(engine.view(match.state, turn.seat))}`;
    const request = {
      context,
      options: options.map(({ id, text }) => ({ id, text })),
      signal: flight.controller.signal,
    };
    new Promise<DecisionResult>((resolve) => {
      resolve(model ? decisions.decide({ ...request, model }) : { ok: false, reason: 'failed' });
    }).then(
      (result) => {
        land(room.code, flight, result);
      },
      () => {
        land(room.code, flight, { ok: false, reason: 'failed' });
      },
    );
  }

  return {
    /** Run after every settle: asks for the open AI turn once, and drops a request whose turn has gone. */
    check(room: MatchRoom): void {
      const turn = openTurn(room);
      if (turn && flights.get(room.code)?.key === turn.key) return;
      cancel(room.code);
      if (turn) ask(room, turn);
    },
    cancel,
    /** How many rooms wait for an answer. */
    size: () => flights.size,
  };
}

export type AiTurns = ReturnType<typeof createAiTurns>;
