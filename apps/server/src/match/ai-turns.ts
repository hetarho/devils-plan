import { AI_BOTS, AI_GAMES, type AiBot } from '@archive/contracts';
import {
  type AnyEngine,
  type WallGoAiOption,
  isRejection,
  wallGoAiActor,
  wallGoAiQuestion,
  wallGoBuiltInActions,
} from '@archive/engine';
import type { Player, RoomSettings, Store } from '../rooms/index.ts';
import type { Timer, TimerClock } from './clock.ts';
import { type DecisionClient, type DecisionResult, missingKeyClient } from './decisions.ts';
import type { MatchRoom } from './model.ts';

// An AI seat's Wall Go turn: when it opens, ask the injected decision client for the options' probabilities and
// play the likeliest one through the same `act` path as a person. A missing key, a failed, unreadable or illegal
// answer, or no answer in time plays the built-in `expert` move for that turn and tells the room's admins
// (ADMIN-3, ADMIN-4, ARCH-14). Engines stay pure; this is the only place that waits on the network.
// A turn shows in two steps as a bot's does: the move at once, the held wall `wallDelayMs` later (ADMIN-9).

export const AI_CONFIG = Object.freeze({
  /** ADMIN-4: how long a turn waits for the decision API before the built-in move plays. */
  timeoutMs: 10_000,
  /**
   * ADMIN-9: how long after the move its wall plays. The Wall Go `expert` bot's step delay, `BOT_TIMES.expert` in
   * packages/engine/src/games/boundary.ts (not exported).
   */
  wallDelayMs: 500,
});

export const NOTICE_NO_KEY = 'AI 키 없음 — 기본 봇으로 둠';
export const NOTICE_FAILED = 'AI 응답 실패 — 기본 봇으로 둠';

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

const actionOf = (entry: unknown): unknown =>
  typeof entry === 'object' && entry !== null ? (entry as { action?: unknown }).action : undefined;

/**
 * ADMIN-4: an option's actions keep the phase's order: one `setup` while placing, one `move` then one `wall` in a
 * move phase. Anything else, a wall before its move included, is an illegal answer.
 */
export function inPhaseOrder(phase: string, actions: readonly unknown[]): boolean {
  const kinds = actions.map(actionOf);
  if (phase === 'setup') return kinds.length === 1 && kinds[0] === 'setup';
  if (phase === 'move') return kinds.length === 2 && kinds[0] === 'move' && kinds[1] === 'wall';
  return false;
}

interface Turn {
  /** The match, the seat and the turn: an answer for any other key is dropped. */
  key: string;
  seat: number;
}

interface Flight {
  key: string;
  options: readonly WallGoAiOption[];
  /**
   * The question's first option, the `expert` move with its wall, kept before any test swap of `options`. A fallback
   * on this turn plays it instead of searching the same board again (ADMIN-8: one search serves both).
   */
  expert?: readonly unknown[];
  controller: AbortController;
  timer?: Timer;
}

/** A wall waiting for its delay: `wall` is the chosen one, or none for the `expert` bot's at the time (ADMIN-9). */
interface Hold {
  key: string;
  seat: number;
  wall?: unknown;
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
  /** The options an AI seat may pick from; the question's shortlist unless a test swaps them (ADMIN-8). */
  options?: (state: Parameters<typeof wallGoAiQuestion>[0]) => WallGoAiOption[];
  /** The built-in `expert` move; `wallGoBuiltInActions` unless a test counts its calls. */
  builtIn?: (state: Parameters<typeof wallGoBuiltInActions>[0]) => unknown[];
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
  options: optionsOf,
  builtIn = wallGoBuiltInActions,
  log = console.error,
}: AiTurnDeps) {
  /** At most one request per room is in flight. */
  const flights = new Map<string, Flight>();
  /** At most one wall per room waits for its delay. */
  const holds = new Map<string, Hold>();
  /** The wall of the move being played right now, picked up by the `check` that the move's settle runs. */
  const staged = new Map<string, { seat: number; wall: unknown }>();
  type State = Parameters<typeof wallGoAiActor>[0];
  const phaseOf = (room: MatchRoom): string =>
    (room.match?.state as State | undefined)?.phase ?? '';

  function openTurn(room: MatchRoom): Turn | null {
    const { match } = room;
    if (!match || room.stage !== 'question' || !isAiGame(match.gameId)) return null;
    const seat = wallGoAiActor(match.state as State);
    if (seat === null) return null;
    return { key: `${match.id}/${String(seat)}/${turnKey(match.state)}`, seat };
  }

  /** Drops the room's pending request, whose answer is then ignored, and its held wall, which then never plays. */
  function cancel(code: string): void {
    const flight = flights.get(code);
    if (flight) {
      flights.delete(code);
      if (flight.timer) clock.clearTimer(flight.timer);
      flight.controller.abort();
    }
    const hold = holds.get(code);
    if (hold) {
      holds.delete(code);
      if (hold.timer) clock.clearTimer(hold.timer);
    }
  }

  /** Whether the engine takes every action in order from the current state, without applying any of them. */
  function legal(room: MatchRoom, seat: number, actions: readonly unknown[]): boolean {
    const { match } = room;
    const engine = match && engines.get(match.gameId);
    if (!match || !engine) return false;
    let state: unknown = match.state;
    for (const action of actions) {
      const next = engine.act(state, seat, action, clock.now());
      if (isRejection(next)) return false;
      state = next.state;
    }
    return true;
  }

  /** Plays a placement at once, or a turn's move at once with its wall held for the delay (ADMIN-9). */
  function playTurn(room: MatchRoom, seat: number, actions: readonly unknown[]): boolean {
    if (!inPhaseOrder(phaseOf(room), actions) || !legal(room, seat, actions)) return false;
    const [first, wall] = actions;
    if (actions.length === 1) return act(room, seat, [first]);
    staged.set(room.code, { seat, wall });
    try {
      return act(room, seat, [first]);
    } finally {
      staged.delete(room.code);
    }
  }

  function play(room: MatchRoom, turn: Turn, flight: Flight, result: DecisionResult): void {
    const chosen = result.ok ? bestOption(flight.options, result.ranking) : undefined;
    if (chosen && playTurn(room, turn.seat, chosen.actions)) return;
    // An answer that names no listed option, is out of the phase's order, or that the engine refuses is a failed
    // answer: none of it played.
    notify(room, !result.ok && result.reason === 'no-key' ? NOTICE_NO_KEY : NOTICE_FAILED);
    const { match } = room;
    if (!match) return;
    // The question already searched this board: its first option is the `expert` move, so a move turn plays it
    // without a second search. Setup, keyless and one-option turns kept nothing and ask the built-in bot.
    if (flight.expert && phaseOf(room) === 'move' && playTurn(room, turn.seat, flight.expert))
      return;
    playTurn(room, turn.seat, builtIn(match.state as State));
  }

  /** The held wall's delay is up: it plays only while its turn is still the open one. */
  function placeWall(code: string, hold: Hold): void {
    if (holds.get(code) !== hold) return;
    holds.delete(code);
    try {
      const room = store.get(code) as MatchRoom | undefined;
      const turn = room && openTurn(room);
      if (!room?.match || turn?.key !== hold.key) return;
      if (hold.wall !== undefined && act(room, hold.seat, [hold.wall])) return;
      act(room, hold.seat, builtIn(room.match.state as State));
    } catch (error) {
      log('ai wall failed', { room: code }, error);
    }
  }

  function holdWall(room: MatchRoom, turn: Turn, wall: unknown): void {
    const hold: Hold = { key: turn.key, seat: turn.seat, ...(wall !== undefined && { wall }) };
    holds.set(room.code, hold);
    hold.timer = clock.setTimer(clock.now() + AI_CONFIG.wallDelayMs, () => {
      placeWall(room.code, hold);
    });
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
    const player = match && room.players.find((entry) => entry.id === match.cast[turn.seat]);
    if (!match || !player) return;
    // Only the engine's question goes out: a text board of this seat's own side and its best options (ADMIN-8).
    // Without a key nothing goes out, so the turn falls back at once without reading the board for a question (ADMIN-4).
    const keyless = decisions === missingKeyClient;
    const question = keyless ? null : wallGoAiQuestion(match.state as State);
    const options = question ? (optionsOf?.(match.state as State) ?? question.options) : [];
    const expert = question?.options[0]?.actions;
    const flight: Flight = {
      key: turn.key,
      options,
      ...(expert && { expert }),
      controller: new AbortController(),
    };
    flights.set(room.code, flight);
    flight.timer = clock.setTimer(clock.now() + AI_CONFIG.timeoutMs, () => {
      flight.controller.abort();
      land(room.code, flight, { ok: false, reason: 'failed' });
    });
    const bot = AI_BOTS.find((entry) => entry.id === aiChoiceOf(room.settings, player));
    const request = {
      context: question?.context ?? '',
      options: options.map(({ id, text }) => ({ id, text })),
      signal: flight.controller.signal,
    };
    // A question with one option plays it without asking the model: no request, no notice (ADMIN-3). It still lands
    // asynchronously, so its move and wall show in two steps like any answer (ADMIN-9).
    const only = question && options.length === 1 ? options[0] : undefined;
    new Promise<DecisionResult>((resolve) => {
      resolve(
        keyless
          ? { ok: false, reason: 'no-key' }
          : only
            ? { ok: true, ranking: [{ id: only.id, probability: 1 }] }
            : bot && question
              ? decisions.decide({ ...request, model: bot.model, api: bot.api })
              : { ok: false, reason: 'failed' },
      );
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
    /**
     * Run after every settle: asks for the open AI turn once, or holds the wall of an AI wall step, and drops a
     * request or a held wall whose turn has gone. A wall step never asks the model (ADMIN-9).
     */
    check(room: MatchRoom): void {
      const turn = openTurn(room);
      const waiting =
        turn &&
        [flights.get(room.code), holds.get(room.code)].some((entry) => entry?.key === turn.key);
      if (waiting) return;
      const move = staged.get(room.code);
      staged.delete(room.code);
      cancel(room.code);
      if (!turn) return;
      if (phaseOf(room) !== 'wall') ask(room, turn);
      else holdWall(room, turn, move?.seat === turn.seat ? move.wall : undefined);
    },
    cancel,
    /** How many rooms wait for an answer or a held wall. */
    size: () => flights.size + holds.size,
  };
}

export type AiTurns = ReturnType<typeof createAiTurns>;
