// The one contract every game port implements (ARCH-7). State, actions, options and views are plain data;
// the caller passes the time, and `deadline` tells the server when `advance` must run next.

import type { BotLevel } from './bots.ts';

/** A seat index in the order the room seated its players. */
export type Seat = number;

/** Who a view is for: one seat, or anyone watching without a seat. */
export type Viewer = Seat | 'spectator';

/** Time in milliseconds since the epoch, always passed in by the caller. */
export type Millis = number;

/** A seated player as the room hands it to `create`. */
export interface SeatInfo {
  name: string;
  bot: boolean;
  /** The seat's own computer level; a seat without one uses the room's bot default (GAMES-11). */
  botDifficulty?: BotLevel;
  /** The server drives this seat through a decision model (ARCH-14). Only Wall Go reads it; other engines ignore it. */
  ai?: boolean;
}

/** A next state and the next time `advance` must run, or null when nothing is scheduled. */
export interface Step<State> {
  state: State;
  deadline: Millis | null;
}

/** Why an action was refused, worded for the player who sent it. */
export interface Rejection {
  reason: string;
}

export type ActResult<State> = Step<State> | Rejection;

export const isRejection = <State>(result: ActResult<State>): result is Rejection =>
  'reason' in result;

export interface GameEngine<State, Action, View, Options> {
  /** The catalogue game id. */
  readonly id: string;
  /** Raised on any change to the game's rules or views; golden records and replays pin it. */
  readonly version: number;
  create(options: Options, seed: number, seats: readonly SeatInfo[], now: Millis): Step<State>;
  act(state: State, seat: Seat, action: Action, now: Millis): ActResult<State>;
  advance(state: State, now: Millis): Step<State>;
  leave(state: State, seat: Seat, now: Millis): Step<State>;
  view(state: State, viewer: Viewer): View;
}

/** Any game's engine, as the registry hands it out before the caller narrows it. */
export type AnyEngine = GameEngine<unknown, unknown, unknown, unknown>;
