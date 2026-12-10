// Hidden Word state, actions, view types and the pure reads of state that rules and views share (ARCH-7).

import type { ViewBoard } from '../memory-hands.ts';
import type { PrivateGame, PrivateSeat } from '../shared/private.ts';
import { required } from '../shared/required.ts';

// Broadcast values: 95% ends the hints, 10 hints in 15 minutes, 5 minutes to answer, 3 stages, first place takes 4 pieces.
export const HINT_LIMIT = 10;

/** One checked word of the prep terminal: its similarity to each word of the seat's envelope, or null without data. */
export interface Probe {
  word: string;
  scores: number[] | null;
}

export interface WordSeat extends PrivateSeat {
  envelope?: number;
  /** The word hidden in round one; round two draws from the envelope's other words. */
  firstWord?: string;
  word?: string | null;
  probes?: Probe[];
  /** The order of leaving (1 = first to leave). */
  leftAt?: number;
}

export interface Hint {
  word: string;
  score: number;
  stage: number;
  automatic: boolean;
}

export interface Revealed {
  text: string;
  detail: string;
  caption: string | undefined;
  tone: string | undefined;
}

export interface Reveal {
  stage: number;
  rows: Revealed[];
  gains: { name: string; points: number }[];
  presenterPoints: number;
}

export interface WordResult {
  scores: Record<string, number>;
  messages?: Record<string, string>;
  ranking: string[];
  pieces?: Record<string, number>;
}

export interface WordCompassState extends PrivateGame {
  /** The score edition this match was dealt with; a state without it is a version-4 game on the original edition. */
  edition?: string;
  seats: WordSeat[];
  result?: WordResult;
  /** Six envelopes of five nouns each. */
  envelopes: string[][];
  /** The order in which seats present. */
  order: string[];
  speaker: string | null;
  orderIndex: number;
  secret: string | null;
  showSecret: boolean;
  stage: number;
  hints: Hint[];
  history: Reveal[];
  /** The answers handed in this stage, by seat id. */
  guesses: Record<string, string[]>;
  /** Seats that chose to write two answers for a piece. */
  wantExtra: string[];
  /** The first of two answers, by seat id. */
  drafts: Record<string, string>;
  /** Seats that already paid a piece this stage. */
  spent: string[];
  /** Spare pieces by seat id. */
  pieces: Record<string, number>;
  exits?: number;
}

/** What a seat sends. The server validates it against the contract; the engine refuses anything unclear. */
export interface WordCompassAction {
  type: string;
  index?: unknown;
  value?: unknown;
}

export interface WordCompassOptions {
  difficulty?: string | undefined;
  botDifficulty?: string | undefined;
  rounds?: number | undefined;
  /** Spare piece balances by seat index; a seat without one cannot pay for a second answer. */
  pieces?: readonly number[] | undefined;
  /** Private: answer words of the room's previous deals. They are never dealt and never appear in a view. */
  exclude?: readonly string[] | undefined;
  /** The score edition to deal from; the original edition unless the caller names one (the server names `CURRENT_WORD_EDITION`). */
  edition?: string | undefined;
}

export interface WordCompassView {
  layout: string;
  title: string;
  phase: string;
  dueAt?: number | undefined;
  help?: string | undefined;
  boards: (ViewBoard & { role?: string })[];
  groups?: ViewGroup[];
  entry?: Record<string, unknown> | undefined;
}

export interface ViewGroup {
  label: string | undefined;
  controls: Record<string, unknown>[];
  style?: string;
}

export const seatFor = (
  game: WordCompassState,
  id: string | null | undefined,
): WordSeat | undefined => game.seats.find((seat) => seat.id === id && !seat.left);
export const activeSeats = (game: WordCompassState): WordSeat[] =>
  game.seats.filter((seat) => !seat.left);
export const has = (record: Record<string, unknown>, id: string): boolean =>
  Object.hasOwn(record, id);

export const openEnvelopes = (game: WordCompassState): number[] =>
  game.envelopes
    .map((_, index) => index)
    .filter((index) => !game.seats.some((seat) => seat.envelope === index));

export const wordChoices = (game: WordCompassState, seat: WordSeat): string[] =>
  required(game.envelopes[required(seat.envelope, 'envelope')], 'envelope words').filter(
    (word) => word !== seat.firstWord,
  );

export const canSpend = (game: WordCompassState, id: string): boolean =>
  !game.spent.includes(id) && (game.pieces[id] ?? 0) > 0;
