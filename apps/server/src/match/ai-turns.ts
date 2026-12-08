import { AI_BOTS, AI_GAMES, type AiBot } from '@archive/contracts';
import {
  type AnyEngine,
  type WallGoAiOption,
  isRejection,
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
  /** The options an AI seat may pick from; the engine's legal options unless a test or the question source swaps it. */
  options?: (state: Parameters<typeof wallGoAiOptions>[0]) => WallGoAiOption[];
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
  options: optionsOf = wallGoAiOptions,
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
    if (match) playTurn(room, turn.seat, wallGoBuiltInActions(match.state as State));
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
      act(room, hold.seat, wallGoBuiltInActions(room.match.state as State));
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
    const engine = match && engines.get(match.gameId);
    const player = match && room.players.find((entry) => entry.id === match.cast[turn.seat]);
    if (!match || !engine || !player) return;
    const options = optionsOf(match.state as State);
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
