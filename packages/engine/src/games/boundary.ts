// Wall Go (벽바둑 2), ported from games/wall-board.mjs and its server.mjs handlers (ARCH-7, ARCH-13): pawns on a
// seven-by-seven grid, a move and a wall per turn, a break once per seat, territory scored when walls part the
// rivals (GAMES-14). Every legacy view, result and refusal is kept as it was, Korean text included.

import type { GameEngine, Seat, Step, Viewer } from '../types.ts';
import { cloneState, seatId, UNAVAILABLE } from './shared/match.ts';
import { required } from './shared/required.ts';
import {
  actor,
  borders,
  byId,
  choices,
  setupKinds,
  SIZE,
  type WallAction,
  type WallOptions,
  type WallRoomResult,
  type WallState,
  type WallView,
} from './boundary/board.ts';
import { advanceBoard, create, leaveBoard, play } from './boundary/rules.ts';

export { aiActor, aiOptions, aiQuestion, builtInActions } from './boundary/ai-seat.ts';
export type { AiOption, AiQuestion } from './boundary/ai-seat.ts';
export { CLASSIC_FIXED_SQUARES } from './boundary/board.ts';
export type {
  Border,
  Kind,
  Move,
  Pawn,
  Phase,
  Standing,
  WallAction,
  WallOptions,
  WallResult,
  WallRoomResult,
  WallSeat,
  WallState,
  WallView,
} from './boundary/board.ts';
export type { Prospect } from './boundary/bot.ts';

// 3: the expert bot reads three turns ahead, so its choices for a seed change (T254).
// 4: the expert bot takes the first equal-best root instead of drawing among them (T259).
// 5: on three playing seats the expert bot reads every seat as playing for its own lead (max^n), so its choices change (T260).
// 6: the expert reading prices a break by how open the board is, so three-seat expert choices change (T261).
// 7: the expert bot plays the first root of the measured tree search and AI seats are offered its most visited roots (T276).
// 8: the season 2 variant `classic` is added (T296); the season 3 rules are unchanged.
// 9: a classic seat whose every pawn is walled in passes on time-out (T309), and the four-seat classic expert plays
//    the tree search instead of the `hard` reading (T310); the season 3 rules are unchanged.
// 10: the search values tied first place on three and four season 2 seats 0.5 each, so `expert` choices there change (T325).
export const ENGINE_VERSION = 10;

function view(game: WallState, viewer: Viewer): WallView {
  const selfId = viewer === 'spectator' ? null : seatId(viewer);
  const seat = game.phase === 'finished' ? null : actor(game);
  const mine = seat !== null && seat.id === selfId;
  const allowed = game.phase === 'setup' ? setupKinds(game) : [];
  const walls = new Set(game.walls);
  return {
    size: SIZE,
    turn: game.turn,
    phase: game.phase,
    round: game.round,
    duel: game.duel,
    survivor: game.survivor,
    activeId: seat?.id ?? null,
    seats: game.seats.map(({ id, name, color, bot, botDifficulty, ai, breaker, left }) => ({
      id,
      name,
      color,
      bot,
      botDifficulty,
      ...(ai && { ai }),
      breaker,
      left,
    })),
    pieces: game.pieces,
    walls: game.walls,
    dueAt: game.dueAt,
    setupKind: allowed.length === 1 ? (allowed[0] ?? null) : null,
    setupKinds: allowed,
    moves: mine && game.phase === 'move' ? choices(game, seat, walls, game.pieces) : [],
    borders:
      mine && game.phase === 'wall' ? borders(walls, required(game.moved, 'moved pawn')) : [],
    moved: game.moved,
    skipped: game.skipped,
    standings: game.standings,
    closing: game.closing ?? null,
    result: game.result,
    ...(game.variant && { variant: game.variant }),
  };
}

const stepOf = (game: WallState): Step<WallState> => ({ state: game, deadline: game.dueAt });

const engine: GameEngine<WallState, WallAction, WallView, WallOptions> & {
  result(state: WallState): WallRoomResult | null;
} = {
  id: 'boundary',
  version: ENGINE_VERSION,
  create: (options, seed, seats, now) => stepOf(create(options, seed, seats, now)),
  act(state, seat: Seat, action, now) {
    const game = cloneState(state);
    const outcome = play(game, seatId(seat), action, now);
    if (outcome !== true) return { reason: outcome || UNAVAILABLE };
    return stepOf(game);
  },
  advance(state, now) {
    const game = cloneState(state);
    advanceBoard(game, now);
    return stepOf(game);
  },
  leave(state, seat, now) {
    const game = cloneState(state);
    leaveBoard(game, seatId(seat), now);
    return stepOf(game);
  },
  view,
  /**
   * The settled result by seat index: a winner takes the whole game, or half of it when a tied board
   * has several winners; everyone else the share of 100 their area covers (server.mjs finishWallBoard).
   */
  result(state) {
    const { result } = state;
    if (!result) return null;
    const share = state.survivor || result.winners.length === 1 ? 1 : 0.5;
    const pieces = state.seats.map((_, index) => result.pieces[seatId(index)] ?? 0);
    const scored = result.scores;
    return {
      scores: state.seats.map((_, index) => {
        const id = seatId(index);
        return result.winners.includes(id) ? share : (byId(scored, id)?.points ?? 0) / 100;
      }),
      messages: state.seats.map(
        (_, index) => `영역 ${String(byId(scored, seatId(index))?.points ?? 0)}칸`,
      ),
      pieces,
    };
  },
};

export default engine;
