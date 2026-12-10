// 하나와 스물 state and actions (GAMES-26): what a seat, a round and the whole match hold, and what a seat may send.

import type { BotLevel } from '../../bots.ts';
import type { RngState } from '../../rng.ts';
import type { LegacyResult } from '../shared/match.ts';
import type { Card, Side } from './cards.ts';

export type Marker = 'high' | 'low' | 'swing';
export type HiLoPhase = 'bet' | 'discard' | 'equation' | 'reveal' | 'finished';

export interface HiLoSeat {
  id: string;
  name: string;
  bot: boolean;
  botDifficulty?: BotLevel | undefined;
  chips: number;
  /** In the round being played: paid the ante. */
  dealt: boolean;
  folded: boolean;
  /** Chips put in the current betting round. */
  put: number;
  /** Raised in the current betting round: a computer raises at most once a round (GAMES-26 r48). */
  raised: boolean;
  hidden: Card | null;
  /** Open cards, public. */
  open: Card[];
  /** The seat's operator cards, public. */
  ops: Card[];
  submitted: boolean;
  /** Left without an equation in time, or no equation could be formed. */
  lost: boolean;
  marker?: Marker | undefined;
  /** The submitted equations, one per side, as card sequences. */
  equations: { side: Side; tokens: Card[]; value: number }[];
  /** When a computer seat acts next. */
  botAt?: number | undefined;
  /** The round in which the seat's chips reached 0. */
  out?: number | undefined;
  left?: boolean | undefined;
  rank?: number | undefined;
}

/** What the table sees of one seat once the round is revealed. */
export interface RevealSeat {
  id: string;
  outcome: 'folded' | 'timeout' | 'played';
  marker: Marker | null;
  hidden: Card | null;
  open: Card[];
  ops: Card[];
  equations: { side: Side; text: string; value: number; distance: number }[];
  award: number;
}

export interface Reveal {
  round: number;
  pot: number;
  /** The seat that took the whole pot by folds or by a winning 스윙, else null. */
  whole: string | null;
  /** The chips no seat won, carried into the next round's pot; an early end gives them to the one seat left with chips, otherwise the match's end leaves them to no one. */
  carried: number;
  /** No round follows this one: the last round was played, or fewer than two seats still have chips. */
  final: boolean;
  /** The one seat left with chips that takes the pot no seat won when no round follows; null when no one does. */
  heir: string | null;
  byFold: boolean;
  high: string[];
  low: string[];
  seats: RevealSeat[];
}

export interface HiLoState {
  rng: RngState;
  botDifficulty?: BotLevel | undefined;
  phase: HiLoPhase;
  round: number;
  turn: number;
  seats: HiLoSeat[];
  deck: Card[];
  pot: number;
  /** Which betting round: 1 before the last open card, 2 after it. */
  betting: 1 | 2;
  bet: number;
  /** The most a bet may reach this betting round: the fewest chips among the seats still in. */
  cap: number;
  /** Seat indexes still to answer in this betting round, in order; the first is the actor. */
  pending: number[];
  /** Seat indexes still to get an open card in the current deal pass. */
  dealing: number[];
  /** The seat that must discard or bet. */
  actor: number | null;
  dueAt?: number | undefined;
  last: Reveal | null;
  ranked: string[];
  log: string[];
  result?: LegacyResult;
}

export interface HiLoOptions {
  botDifficulty?: BotLevel;
}

export type HiLoView = Record<string, unknown>;

/**
 * `check`, `call`, `fold`, `raise` (to a total bet), `discard` (a card id when a 곱하기 card was dealt) and `submit`:
 * a marker with one equation as an ordered list of the seat's card ids, or two for 스윙.
 */
export type HiLoAction =
  | { type: 'check' }
  | { type: 'call' }
  | { type: 'fold' }
  | { type: 'raise'; to: number }
  | { type: 'discard'; card: string }
  | { type: 'submit'; marker: 'high' | 'low'; cards: string[] }
  | { type: 'submit'; marker: 'swing'; high: string[]; low: string[] };

export const format = (seat: HiLoSeat) => `${seat.name}${seat.bot ? ' (봇)' : ''}`;

export const heldOf = (seat: HiLoSeat): Card[] => [
  ...(seat.hidden ? [seat.hidden] : []),
  ...seat.open,
  ...seat.ops,
];

export const discardable = (seat: HiLoSeat): Card[] =>
  seat.ops.filter(
    (card) => card.kind === 'plus' || card.kind === 'minus' || card.kind === 'multiply',
  );
