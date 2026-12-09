// 하나와 스물 (GAMES-26): two to six seats build equations from dealt cards and bet chips on them. An equation marked
// 하이 is judged by its distance from 20, one marked 로우 by its distance from 1, and 스윙 submits one for each side.
// A site game built on the type of play of the season 1 day 6 main match; the rules and the site rules it adds are in
// spec/ssot/GAMES.md (GAMES-26) and the evidence in spec/reports/261209-legendev.md section 1.
//
// One round runs on the server's clock, in this order:
//   deal     every seat pays the ante and gets a hidden number card and two open cards (a root or a multiply card among
//            them is settled at once: a root brings one more number, a multiply card makes its seat discard)
//   bet 1    check, call, raise or fold, 60 seconds a step
//   deal     one more open card each, then
//   bet 2    the same
//   equation each seat still in secretly marks 하이, 로우 or 스윙 and submits its equation within 90 seconds
//   reveal   everything is public and the pot is paid

import { botLevel, levelTable, type BotLevel } from '../bots.ts';
import { createRng, int, shuffle, type RngState } from '../rng.ts';
import type { GameEngine, Millis, SeatInfo, Step, Viewer } from '../types.ts';
import {
  cloneState,
  nextAfter,
  resultBySeat,
  seatId,
  UNAVAILABLE,
  type LegacyResult,
} from './shared/match.ts';

export const ENGINE_VERSION = 4;

/** Seats a table holds (GAMES-26). */
export const MIN_SEATS = 2;
export const MAX_SEATS = 6;

/** The match's numbers: chips, rounds, targets and the three clocks. */
export const HI_LO = Object.freeze({
  startChips: 20,
  rounds: 10,
  ante: 1,
  /** A betting or discard step. */
  stepMs: 60_000,
  /** The window to submit a marker and equations. */
  equationMs: 90_000,
  /** How long a round's reveal stays on the table before the next round is dealt. */
  revealMs: 10_000,
  highTarget: 20,
  lowTarget: 1,
  /** Distances this close count as equal before the card-and-tier tie-break. */
  epsilon: 1e-9,
});

export type Tier = 'black' | 'bronze' | 'silver' | 'gold';
/** Lowest first: 흑 < 동 < 은 < 금. */
export const TIERS: readonly Tier[] = ['black', 'bronze', 'silver', 'gold'];
const tierRank = (tier: Tier) => TIERS.indexOf(tier);

export type OperatorKind = 'plus' | 'minus' | 'multiply' | 'divide';
export type Card =
  | { id: string; kind: 'number'; value: number; tier: Tier }
  | { id: string; kind: 'root' }
  | { id: string; kind: OperatorKind };

export type Marker = 'high' | 'low' | 'swing';
export type Side = 'high' | 'low';
export type HiLoPhase = 'bet' | 'discard' | 'equation' | 'reveal' | 'finished';

const TARGET: Record<Side, number> = { high: HI_LO.highTarget, low: HI_LO.lowTarget };
const OPERATORS: readonly string[] = ['plus', 'minus', 'multiply', 'divide'];

const at = <T>(values: readonly T[], index: number): T => {
  const value = values[index];
  if (value === undefined) throw new RangeError(`no entry ${String(index)}`);
  return value;
};

// ── cards and equations ──────────────────────────────────────────────────────────────────────────────────────

/** The 52-card deck: numbers 0–10 in four tiers, four 루트 and four 곱하기 (GAMES-26). */
export function buildDeck(): Card[] {
  const deck: Card[] = [];
  for (let value = 0; value <= 10; value += 1) {
    TIERS.forEach((tier, rank) => {
      deck.push({ id: `n${String(value)}-${String(rank)}`, kind: 'number', value, tier });
    });
  }
  for (let index = 1; index <= 4; index += 1) {
    deck.push({ id: `r${String(index)}`, kind: 'root' });
    deck.push({ id: `x${String(index)}`, kind: 'multiply' });
  }
  return deck;
}

/** A seat's own 더하기, 빼기 and 나누기 cards. */
const operatorCards = (index: number): Card[] =>
  (['plus', 'minus', 'divide'] as const).map((kind) => ({ id: `p${String(index)}-${kind}`, kind }));

/**
 * The value of a sequence of card ids' cards: operands and operators alternate, a root sits directly before the number
 * it covers, 곱하기 and 나누기 bind before 더하기 and 빼기 and nothing groups. Null where the sequence is not an
 * equation or divides by zero.
 */
export function evaluate(tokens: readonly Card[]): number | null {
  let index = 0;
  const operand = (): number | null => {
    let root = false;
    let card = tokens[index];
    if (card?.kind === 'root') {
      root = true;
      index += 1;
      card = tokens[index];
    }
    if (card?.kind !== 'number') return null;
    index += 1;
    return root ? Math.sqrt(card.value) : card.value;
  };
  const head = operand();
  if (head === null) return null;
  let sum = 0;
  let sign = 1;
  let term = head;
  while (index < tokens.length) {
    const op = tokens[index];
    index += 1;
    if (!op || !OPERATORS.includes(op.kind)) return null;
    const value = operand();
    if (value === null) return null;
    if (op.kind === 'multiply') term *= value;
    else if (op.kind === 'divide') {
      if (value === 0) return null;
      term /= value;
    } else {
      sum += sign * term;
      sign = op.kind === 'plus' ? 1 : -1;
      term = value;
    }
  }
  const result = sum + sign * term;
  return Number.isFinite(result) ? result : null;
}

const SYMBOL: Record<string, string> = {
  plus: '+',
  minus: '−',
  multiply: '×',
  divide: '÷',
  root: '√',
};

/** An equation as text: `√9 + 4 × 2`. */
export const equationText = (tokens: readonly Card[]): string =>
  tokens.map((card) => (card.kind === 'number' ? String(card.value) : SYMBOL[card.kind])).join(' ');

const heldOf = (seat: HiLoSeat): Card[] => [
  ...(seat.hidden ? [seat.hidden] : []),
  ...seat.open,
  ...seat.ops,
];

function orderedSelections<T>(items: readonly T[], size: number): T[][] {
  if (size === 0) return [[]];
  const out: T[][] = [];
  items.forEach((item, index) => {
    const rest = [...items.slice(0, index), ...items.slice(index + 1)];
    for (const tail of orderedSelections(rest, size - 1)) out.push([item, ...tail]);
  });
  return out;
}

export interface Equation {
  tokens: Card[];
  value: number;
}

/**
 * Every equation the cards form. With `useAll` each card is used once; otherwise any ordered part of them, the
 * numbers and as many operators as fit, which is what a seat can still reach before its last card is dealt.
 */
export function allEquations(cards: readonly Card[], useAll: boolean): Equation[] {
  const numbers = cards.filter((card) => card.kind === 'number');
  const roots = cards.filter((card) => card.kind === 'root');
  const ops = cards.filter((card) => OPERATORS.includes(card.kind));
  if (useAll && (ops.length !== numbers.length - 1 || roots.length > numbers.length)) return [];
  const size = useAll ? numbers.length : Math.min(numbers.length, ops.length + 1);
  if (size === 0) return [];
  const out: Equation[] = [];
  for (const picked of orderedSelections(numbers, size)) {
    for (const between of orderedSelections(ops, size - 1)) {
      for (let mask = 0; mask < 1 << size; mask += 1) {
        let covered = 0;
        for (let bit = 0; bit < size; bit += 1) covered += (mask >> bit) & 1;
        if (useAll ? covered !== roots.length : covered > roots.length) continue;
        const tokens: Card[] = [];
        let used = 0;
        picked.forEach((number, position) => {
          if ((mask >> position) & 1) tokens.push(at(roots, used++));
          tokens.push(number);
          const op = between[position];
          if (op) tokens.push(op);
        });
        const value = evaluate(tokens);
        if (value !== null) out.push({ tokens, value });
      }
    }
  }
  return out;
}

const distanceOf = (side: Side, value: number) => Math.abs(value - TARGET[side]);

/**
 * The tie-break key of a seat's cards on a side, larger is better: the largest number card on 하이 and the smallest on
 * 로우, then the higher tier on 하이 and the lower tier on 로우.
 */
export function cardKey(cards: readonly Card[], side: Side): [number, number] {
  const numbers = cards.flatMap((card) => (card.kind === 'number' ? [card] : []));
  if (!numbers.length) return [0, 0];
  const values = numbers.map((card) => card.value);
  const extreme = side === 'high' ? Math.max(...values) : Math.min(...values);
  const ranks = numbers.filter((card) => card.value === extreme).map((card) => tierRank(card.tier));
  return side === 'high' ? [extreme, Math.max(...ranks)] : [-extreme, -Math.min(...ranks)];
}

interface Contender {
  seat: number;
  side: Side;
  distance: number;
  key: [number, number];
  swing: boolean;
}

/** Negative when `a` beats `b`: the closer distance, then the card key. */
function compare(a: Contender, b: Contender): number {
  if (Math.abs(a.distance - b.distance) > HI_LO.epsilon) return a.distance < b.distance ? -1 : 1;
  if (a.key[0] !== b.key[0]) return a.key[0] > b.key[0] ? -1 : 1;
  if (a.key[1] !== b.key[1]) return a.key[1] > b.key[1] ? -1 : 1;
  return 0;
}

/** The contenders nobody beats: one, or several that tie all the way. */
function topOf(pool: readonly Contender[]): Contender[] {
  let best: Contender[] = [];
  for (const entry of pool) {
    const head = best[0];
    const order = head ? compare(entry, head) : -1;
    if (order < 0) best = [entry];
    else if (order === 0) best.push(entry);
  }
  return best;
}

// ── state ────────────────────────────────────────────────────────────────────────────────────────────────────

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

// ── bots ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * How a computer plays (GAMES-11, GAMES-26). `search` is how many equations it tries per side, `side` whether it
 * picks its side at random or by the closer distance, `swing` the distance both sides must be within for 스윙,
 * `raise` and `call` the strengths at which it raises and stops folding, `openShare` the most of the cap its
 * first-betting-round raise takes the bet to, `raiseShare` the share of the room left it raises by in the second
 * round (a computer raises at most once a betting round, GAMES-26 r48), `noise` the spread on its strength and
 * `readOpen` whether it reads rivals' open cards and folds against a visibly stronger side. `normal` is tuned by T303
 * against GAMES-20.
 */
export interface HiLoLevel {
  search: number;
  side: 'random' | 'best';
  swing: number;
  raise: number;
  call: number;
  openShare: number;
  raiseShare: number;
  noise: number;
  readOpen: boolean;
}

export const HI_LO_LEVELS = levelTable<HiLoLevel>({
  beginner: {
    search: 4,
    side: 'random',
    swing: 0,
    raise: 2,
    call: 0,
    openShare: 0.1,
    raiseShare: 0.2,
    noise: 0.5,
    readOpen: false,
  },
  easy: {
    search: 8,
    side: 'random',
    swing: 0,
    raise: 0.85,
    call: 0,
    openShare: 0.15,
    raiseShare: 0.3,
    noise: 0.35,
    readOpen: false,
  },
  normal: {
    search: 40,
    side: 'best',
    swing: 0.35,
    raise: 0.7,
    call: 0.2,
    openShare: 0.2,
    raiseShare: 0.4,
    noise: 0.35,
    readOpen: false,
  },
  hard: {
    search: 600,
    side: 'best',
    swing: 0.4,
    raise: 0.6,
    call: 0.25,
    openShare: 0.25,
    raiseShare: 0.5,
    noise: 0.15,
    readOpen: false,
  },
  expert: {
    search: Infinity,
    side: 'best',
    swing: 0.5,
    raise: 0.55,
    call: 0.3,
    openShare: 0.3,
    raiseShare: 0.6,
    noise: 0.05,
    readOpen: true,
  },
});

/** How soon a computer acts after its step opens, by level. */
const THINK_MS = levelTable({ beginner: 2400, easy: 1900, normal: 1400, hard: 1000, expert: 700 });
/** The scale a distance is turned into a 0–1 strength by: exp(−distance / scale). */
const STRENGTH_SCALE = 2.5;
/** How much closer a rival's open cards must already be before an `expert` calls it visibly stronger. */
const VISIBLE_MARGIN = 0.5;

/** The best of `tries` sampled equations on a side, or of all of them when `tries` covers the list. */
export function bestOf(
  rng: RngState,
  list: readonly Equation[],
  side: Side,
  tries: number,
): (Equation & { distance: number }) | null {
  if (!list.length) return null;
  let best: (Equation & { distance: number }) | null = null;
  const consider = (equation: Equation) => {
    const distance = distanceOf(side, equation.value);
    if (!best || distance < best.distance - HI_LO.epsilon) best = { ...equation, distance };
  };
  if (tries >= list.length) list.forEach(consider);
  else
    for (let count = 0; count < tries; count += 1) consider(at(list, int(rng, 0, list.length - 1)));
  return best;
}

const levelOf = (game: HiLoState, seat: HiLoSeat) =>
  HI_LO_LEVELS[botLevel(seat, game.botDifficulty)];

/** The closest distance the cards can still reach on either side. */
function reach(rng: RngState, cards: readonly Card[], tries: number) {
  const list = allEquations(cards, false);
  return {
    high: bestOf(rng, list, 'high', tries)?.distance ?? Infinity,
    low: bestOf(rng, list, 'low', tries)?.distance ?? Infinity,
  };
}

/** A computer's discard when a 곱하기 card arrives: keep what reaches closest. */
function botDiscard(game: HiLoState, index: number): string {
  const seat = at(game.seats, index);
  const options = discardable(seat);
  const level = levelOf(game, seat);
  if (level.search < 100) return at(options, int(game.rng, 0, options.length - 1)).id;
  let best = at(options, options.length - 1);
  let bestReach = Infinity;
  for (const option of [...options].reverse()) {
    const left = [...heldOf(seat)].filter((card) => card.id !== option.id);
    const { high, low } = reach(game.rng, left, level.search);
    const closest = Math.min(high, low);
    if (closest < bestReach - HI_LO.epsilon) {
      bestReach = closest;
      best = option;
    }
  }
  return best.id;
}

/** What a computer seat does at a betting step, from its own cards and what the table shows. */
function botBet(game: HiLoState, index: number): HiLoAction {
  const seat = at(game.seats, index);
  const level = levelOf(game, seat);
  const { high, low } = reach(game.rng, heldOf(seat), level.search);
  const side: Side =
    level.side === 'random'
      ? int(game.rng, 0, 1) === 0
        ? 'high'
        : 'low'
      : high <= low
        ? 'high'
        : 'low';
  const distance = side === 'high' ? high : low;
  const draw = int(game.rng, 0, 999_999) / 1_000_000;
  const strength = Math.min(
    1,
    Math.max(0, Math.exp(-distance / STRENGTH_SCALE) * (1 + level.noise * (draw * 2 - 1))),
  );
  const facing = game.bet > seat.put;
  const room = game.cap - game.bet;
  let behind = false;
  if (level.readOpen) {
    for (const [rival, other] of game.seats.entries()) {
      if (rival === index || !other.dealt || other.folded) continue;
      const seen = reach(game.rng, [...other.open, ...other.ops], Infinity);
      if ((side === 'high' ? seen.high : seen.low) + VISIBLE_MARGIN < distance) behind = true;
    }
  }
  // at most one raise a betting round; later it checks, calls or folds
  const mayRaise = !seat.raised && strength >= level.raise && room >= 1;
  // the first round's raise stays under a small share of the cap; the second round's is a share of the room left
  const raiseTo = (): number | null => {
    if (game.betting === 1) {
      const ceiling = Math.min(game.cap, Math.max(1, Math.floor(game.cap * level.openShare)));
      if (ceiling <= game.bet) return null;
      return Math.min(ceiling, game.bet + Math.max(1, Math.round((ceiling - game.bet) * strength)));
    }
    return Math.min(
      game.cap,
      game.bet + Math.max(1, Math.round(room * level.raiseShare * strength)),
    );
  };
  if (!facing) {
    if (!behind && mayRaise) {
      const to = raiseTo();
      if (to !== null) return { type: 'raise', to };
    }
    return { type: 'check' };
  }
  if (behind || (level.call > 0 && strength < level.call)) return { type: 'fold' };
  if (mayRaise) {
    const to = raiseTo();
    if (to !== null) return { type: 'raise', to };
  }
  return { type: 'call' };
}

/** What a computer submits: the side it judges closer, or both sides when both are within its swing distance. */
function botSubmit(game: HiLoState, index: number): HiLoAction | null {
  const seat = at(game.seats, index);
  const level = levelOf(game, seat);
  const list = allEquations(heldOf(seat), true);
  const high = bestOf(game.rng, list, 'high', level.search);
  const low = bestOf(game.rng, list, 'low', level.search);
  if (!high || !low) return null;
  const ids = (equation: Equation) => equation.tokens.map((card) => card.id);
  if (level.swing > 0 && high.distance <= level.swing && low.distance <= level.swing) {
    return { type: 'submit', marker: 'swing', high: ids(high), low: ids(low) };
  }
  const pickHigh =
    level.side === 'random'
      ? int(game.rng, 0, 1) === 0
      : high.distance <= low.distance + HI_LO.epsilon;
  return pickHigh
    ? { type: 'submit', marker: 'high', cards: ids(high) }
    : { type: 'submit', marker: 'low', cards: ids(low) };
}

// ── the round ────────────────────────────────────────────────────────────────────────────────────────────────

const format = (seat: HiLoSeat) => `${seat.name}${seat.bot ? ' (봇)' : ''}`;
const touch = (game: HiLoState) => {
  game.turn += 1;
};
const live = (game: HiLoState): number[] =>
  game.seats.flatMap((seat, index) => (seat.dealt && !seat.folded ? [index] : []));
const discardable = (seat: HiLoSeat): Card[] =>
  seat.ops.filter(
    (card) => card.kind === 'plus' || card.kind === 'minus' || card.kind === 'multiply',
  );

/** A computer seat acts after its think time; a person has none. */
function arm(game: HiLoState, index: number, time: Millis): void {
  const seat = at(game.seats, index);
  seat.botAt =
    seat.bot && !seat.left ? time + THINK_MS[botLevel(seat, game.botDifficulty)] : undefined;
}

const drawAny = (game: HiLoState): Card => {
  const card = game.deck.pop();
  if (!card) throw new RangeError('the deck is empty');
  return card;
};

/** One number card from the deck: the draw a hidden card makes, other cards shown and returned until a number. */
function drawNumber(game: HiLoState): Card {
  const indexes = game.deck.flatMap((card, index) => (card.kind === 'number' ? [index] : []));
  const index = at(indexes, int(game.rng, 0, indexes.length - 1));
  return at(game.deck.splice(index, 1), 0);
}

/** Opens a round on top of the pot an earlier round carried, if any. */
function startRound(game: HiLoState, time: Millis): void {
  game.round += 1;
  game.last = null;
  game.deck = shuffle(game.rng, buildDeck());
  game.seats.forEach((seat, index) => {
    seat.dealt = !seat.left && seat.chips >= HI_LO.ante;
    seat.folded = false;
    seat.put = 0;
    seat.hidden = null;
    seat.open = [];
    seat.ops = operatorCards(index);
    seat.submitted = false;
    seat.lost = false;
    seat.marker = undefined;
    seat.equations = [];
    seat.botAt = undefined;
    if (seat.dealt) {
      seat.chips -= HI_LO.ante;
      game.pot += HI_LO.ante;
    }
  });
  const order = tableOrder(game);
  for (const index of order) at(game.seats, index).hidden = drawNumber(game);
  game.dealing = [...order, ...order];
  game.betting = 1;
  game.log.push(`${String(game.round)}라운드 시작`);
  touch(game);
  dealNext(game, time);
}

/** The seats in the round starting at the one that opens: it moves one seat on every round. */
function tableOrder(game: HiLoState): number[] {
  const count = game.seats.length;
  const start = (game.round - 1) % count;
  return Array.from({ length: count }, (_, step) => (start + step) % count).filter(
    (index) => at(game.seats, index).dealt && !at(game.seats, index).folded,
  );
}

/** Deals the queued open cards; stops at a 곱하기 card until its seat has discarded. */
function dealNext(game: HiLoState, time: Millis): void {
  while (game.dealing.length) {
    const index = at(game.dealing, 0);
    game.dealing.shift();
    const seat = at(game.seats, index);
    const card = drawAny(game);
    if (card.kind === 'root') {
      seat.open.push(card, drawNumber(game));
    } else if (card.kind === 'multiply') {
      seat.ops.push(card);
      game.phase = 'discard';
      game.actor = index;
      game.dueAt = time + HI_LO.stepMs;
      arm(game, index, time);
      touch(game);
      return;
    } else {
      seat.open.push(card);
    }
  }
  startBetting(game, time);
}

function startBetting(game: HiLoState, time: Millis): void {
  const inRound = live(game);
  game.bet = 0;
  game.cap = Math.min(...inRound.map((index) => at(game.seats, index).chips));
  game.seats.forEach((seat) => {
    seat.put = 0;
    seat.raised = false;
  });
  // nobody can stake a chip: the step is skipped
  if (game.cap < 1) {
    endBetting(game, time);
    return;
  }
  game.phase = 'bet';
  game.pending = tableOrder(game);
  game.actor = at(game.pending, 0);
  game.dueAt = time + HI_LO.stepMs;
  arm(game, game.actor, time);
  touch(game);
}

function endBetting(game: HiLoState, time: Millis): void {
  game.pending = [];
  game.actor = null;
  if (game.betting === 1) {
    game.betting = 2;
    game.dealing = tableOrder(game);
    dealNext(game, time);
  } else {
    startEquations(game, time);
  }
}

const pay = (game: HiLoState, seat: HiLoSeat, amount: number) => {
  seat.chips -= amount;
  seat.put += amount;
  game.pot += amount;
};

/** The betting step of `index`: check, call, raise or fold. */
function playBet(
  game: HiLoState,
  index: number,
  move: Partial<HiLoAction>,
  time: Millis,
): string | true {
  if (game.phase !== 'bet' || game.actor !== index) return '지금은 내 차례가 아니에요.';
  const seat = at(game.seats, index);
  const facing = game.bet > seat.put;
  if (move.type === 'check') {
    if (facing) return '앞선 베팅이 있어 체크할 수 없어요. 콜, 레이즈, 폴드 중에서 골라 주세요.';
    game.pending.shift();
  } else if (move.type === 'call') {
    if (!facing) return '받을 베팅이 없어요. 체크하거나 베팅해 주세요.';
    pay(game, seat, game.bet - seat.put);
    game.pending.shift();
  } else if (move.type === 'fold') {
    if (!facing) return '받을 베팅이 없을 때는 접을 수 없어요. 체크해 주세요.';
    game.pending.shift();
    seat.folded = true;
    game.log.push(`${format(seat)} 폴드`);
  } else if (move.type === 'raise') {
    const to = move.to;
    if (!Number.isInteger(to) || typeof to !== 'number') return '올릴 칩 수를 정수로 보내 주세요.';
    if (to <= game.bet) return `지금 베팅 ${String(game.bet)}칩보다 높게 올려야 해요.`;
    if (to > game.cap) return `이번 베팅은 ${String(game.cap)}칩까지만 올릴 수 있어요.`;
    pay(game, seat, to - seat.put);
    game.bet = to;
    seat.raised = true;
    // every other seat answers the raise, starting with the seat after the raiser in table order
    const order = tableOrder(game);
    const from = order.indexOf(index);
    game.pending = [...order.slice(from + 1), ...order.slice(0, from)];
    game.log.push(`${format(seat)} ${String(to)}칩으로 레이즈`);
  } else {
    return UNAVAILABLE;
  }
  afterBetStep(game, time);
  return true;
}

function afterBetStep(game: HiLoState, time: Millis): void {
  touch(game);
  if (settleByFold(game, time)) return;
  const next = game.pending[0];
  if (next === undefined) {
    endBetting(game, time);
    return;
  }
  game.actor = next;
  game.dueAt = time + HI_LO.stepMs;
  arm(game, next, time);
}

/** The last seat still in takes the pot without an equation. Returns whether the round ended. */
function settleByFold(game: HiLoState, time: Millis): boolean {
  const inRound = live(game);
  if (inRound.length > 1) return false;
  const winner = at(game.seats, at(inRound, 0));
  const awards: Record<string, number> = { [winner.id]: game.pot };
  finishRound(game, time, {
    whole: winner.id,
    carried: 0,
    byFold: true,
    high: [],
    low: [],
    awards,
  });
  return true;
}

/** A person's 곱하기 discard, or the default of a time-out: the dealt 곱하기 card itself. */
function playDiscard(
  game: HiLoState,
  index: number,
  move: Partial<HiLoAction>,
  time: Millis,
): string | true {
  if (game.phase !== 'discard' || game.actor !== index) return '지금은 버릴 차례가 아니에요.';
  const seat = at(game.seats, index);
  const options = discardable(seat);
  const card =
    move.type === 'discard' ? options.find((option) => option.id === move.card) : undefined;
  if (!card)
    return '더하기, 빼기, 곱하기 카드 가운데 한 장을 골라 버려 주세요. 나누기는 버릴 수 없어요.';
  seat.ops = seat.ops.filter((other) => other.id !== card.id);
  seat.open.push(drawNumber(game));
  game.actor = null;
  touch(game);
  dealNext(game, time);
  return true;
}

function startEquations(game: HiLoState, time: Millis): void {
  game.phase = 'equation';
  game.actor = null;
  game.pending = [];
  game.dueAt = time + HI_LO.equationMs;
  for (const index of live(game)) arm(game, index, time);
  touch(game);
}

const NOT_AN_EQUATION =
  '계산할 수 없는 식이에요. 숫자와 연산 카드를 번갈아 놓고, 루트는 덮을 숫자 바로 앞에 두고, 0으로 나누지 마세요.';

function sequence(seat: HiLoSeat, ids: unknown): Equation | string {
  const held = heldOf(seat);
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string'))
    return '카드 순서를 보내 주세요.';
  const list = ids as string[];
  if (new Set(list).size !== list.length || list.length !== held.length) {
    return '가진 카드를 모두 한 번씩 써야 해요.';
  }
  const tokens: Card[] = [];
  for (const id of list) {
    const card = held.find((candidate) => candidate.id === id);
    if (!card) return '내 카드가 아니에요.';
    tokens.push(card);
  }
  const value = evaluate(tokens);
  return value === null ? NOT_AN_EQUATION : { tokens, value };
}

function playSubmit(
  game: HiLoState,
  index: number,
  move: Partial<HiLoAction>,
  time: Millis,
): string | true {
  const seat = at(game.seats, index);
  if (game.phase !== 'equation' || !seat.dealt || seat.folded) return UNAVAILABLE;
  if (seat.submitted) return '이미 식을 냈어요.';
  if (move.type !== 'submit') return UNAVAILABLE;
  const chosen: { side: Side; ids: unknown }[] =
    move.marker === 'swing'
      ? [
          { side: 'high', ids: move.high },
          { side: 'low', ids: move.low },
        ]
      : move.marker === 'high' || move.marker === 'low'
        ? [{ side: move.marker, ids: move.cards }]
        : [];
  if (!chosen.length) return '하이, 로우, 스윙 가운데 하나를 골라 주세요.';
  const equations: HiLoSeat['equations'] = [];
  for (const { side, ids } of chosen) {
    const built = sequence(seat, ids);
    if (typeof built === 'string') return built;
    equations.push({ side, ...built });
  }
  seat.marker = move.marker;
  seat.equations = equations;
  seat.submitted = true;
  seat.botAt = undefined;
  touch(game);
  if (live(game).every((other) => at(game.seats, other).submitted || at(game.seats, other).lost)) {
    reveal(game, time);
  }
  return true;
}

/** Settles the equations: 스윙 must win both sides, the best 하이 and 로우 split the pot. */
function reveal(game: HiLoState, time: Millis): void {
  const inRound = live(game);
  const contenders: Contender[] = inRound.flatMap((index) => {
    const seat = at(game.seats, index);
    if (!seat.submitted) return [];
    const cards = heldOf(seat);
    return seat.equations.map((equation) => ({
      seat: index,
      side: equation.side,
      distance: distanceOf(equation.side, equation.value),
      key: cardKey(cards, equation.side),
      swing: seat.marker === 'swing',
    }));
  });
  const sides = (pool: readonly Contender[]) => ({
    high: topOf(pool.filter((entry) => entry.side === 'high')),
    low: topOf(pool.filter((entry) => entry.side === 'low')),
  });
  const awards: Record<string, number> = {};
  const give = (index: number, amount: number) => {
    const id = at(game.seats, index).id;
    awards[id] = (awards[id] ?? 0) + amount;
  };
  let whole: string | null = null;
  let pool = contenders;
  const first = sides(pool);
  const sweep = pool.find(
    (entry) =>
      entry.swing &&
      first.high.length === 1 &&
      first.low.length === 1 &&
      at(first.high, 0).seat === entry.seat &&
      at(first.low, 0).seat === entry.seat,
  );
  if (sweep) {
    whole = at(game.seats, sweep.seat).id;
    give(sweep.seat, game.pot);
  } else {
    // a 스윙 that does not win both sides loses both; the sides are judged among the other seats
    pool = pool.filter((entry) => !entry.swing);
  }
  const { high, low } = sides(pool);
  if (!sweep) {
    if (high.length && low.length) {
      const half = Math.floor(game.pot / 2);
      for (const entry of high) give(entry.seat, Math.floor(half / high.length));
      for (const entry of low) give(entry.seat, Math.floor(half / low.length));
    } else if (high.length || low.length) {
      const winners = high.length ? high : low;
      for (const entry of winners) give(entry.seat, Math.floor(game.pot / winners.length));
    }
  }
  // no seat won either side (every seat missed its time or failed its 스윙): the pot carries over
  const carried = !sweep && !high.length && !low.length ? game.pot : 0;
  finishRound(game, time, {
    whole,
    carried,
    byFold: false,
    high: high.map((entry) => at(game.seats, entry.seat).id),
    low: low.map((entry) => at(game.seats, entry.seat).id),
    awards,
  });
}

interface Settlement {
  whole: string | null;
  carried: number;
  byFold: boolean;
  high: string[];
  low: string[];
  awards: Record<string, number>;
}

/** Pays the awards, records the public reveal and opens the pause before the next round. */
function finishRound(game: HiLoState, time: Millis, settlement: Settlement): void {
  const { awards, byFold } = settlement;
  const record: Reveal = {
    round: game.round,
    pot: game.pot,
    whole: settlement.whole,
    carried: settlement.carried,
    final: false,
    heir: null,
    byFold,
    high: settlement.high,
    low: settlement.low,
    seats: game.seats.flatMap((seat) => {
      if (!seat.dealt) return [];
      const played = seat.submitted && !byFold;
      return [
        {
          id: seat.id,
          outcome: seat.folded ? 'folded' : played ? 'played' : 'timeout',
          marker: played ? (seat.marker ?? null) : null,
          // a fold keeps its cards hidden; a seat that stayed shows them
          hidden: seat.folded || byFold ? null : seat.hidden,
          open: seat.open,
          ops: seat.ops,
          equations: played
            ? seat.equations.map((equation) => ({
                side: equation.side,
                text: equationText(equation.tokens),
                value: equation.value,
                distance: distanceOf(equation.side, equation.value),
              }))
            : [],
          award: awards[seat.id] ?? 0,
        } satisfies RevealSeat,
      ];
    }),
  };
  for (const seat of game.seats) {
    seat.chips += awards[seat.id] ?? 0;
    seat.botAt = undefined;
    if (seat.dealt && seat.chips === 0 && seat.out === undefined) seat.out = game.round;
  }
  // A pot no seat won is carried only when a round follows; otherwise afterReveal gives it to the one seat left
  // with chips before the last round, or to no one (GAMES-26).
  const staying = seatsStaying(game);
  record.final = game.round >= HI_LO.rounds || staying.length < 2;
  if (record.final && settlement.carried && game.round < HI_LO.rounds)
    record.heir = staying[0]?.id ?? null;
  const winners = game.seats.filter((seat) => (awards[seat.id] ?? 0) > 0).map(format);
  game.log.push(
    `${String(game.round)}라운드 · ${winners.length ? `${winners.join(', ')} 승리` : '승자 없음'} · 판돈 ${String(game.pot)}칩${settlement.carried && !record.final ? ' 이월' : ''}`,
  );
  game.last = record;
  game.pot = settlement.carried;
  game.phase = 'reveal';
  game.actor = null;
  game.pending = [];
  game.dueAt = time + HI_LO.revealMs;
  touch(game);
}

/** The seats that could be dealt another round: still at the table with chips for the ante. */
const seatsStaying = (game: HiLoState): HiLoSeat[] =>
  game.seats.filter((seat) => !seat.left && seat.chips >= HI_LO.ante);

/** Ends the match after the last round or when fewer than two seats still playing have chips (GAMES-26 r47). */
function afterReveal(game: HiLoState, time: Millis): void {
  if (game.round >= HI_LO.rounds) {
    settleFinal(game);
    return;
  }
  const playing = seatsStaying(game);
  if (playing.length > 1) {
    startRound(game, time);
    return;
  }
  // the one seat left takes a carried pot, as the last seat in a round would; with none left it goes to no one
  const lone = playing[0];
  if (lone && game.pot > 0) {
    game.log.push(`${format(lone)} · 남은 판돈 ${String(game.pot)}칩을 가져감`);
    lone.chips += game.pot;
    game.pot = 0;
  }
  settleFinal(game);
}

/** Ranks by chips; seats that ran out earlier rank lower, equal seats share the rank. A pot still left goes to no one. */
function settleFinal(game: HiLoState): void {
  if (game.pot > 0) game.log.push(`남은 판돈 ${String(game.pot)}칩은 아무에게도 가지 않음`);
  game.pot = 0;
  const key = (seat: HiLoSeat) => [seat.chips, seat.out ?? Infinity] as const;
  const ordered = [...game.seats].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    return y[0] - x[0] || y[1] - x[1];
  });
  const same = (a: HiLoSeat, b: HiLoSeat) => key(a)[0] === key(b)[0] && key(a)[1] === key(b)[1];
  ordered.forEach((seat, index) => {
    const before = ordered[index - 1];
    seat.rank = before && same(before, seat) ? at(ordered, index - 1).rank : index + 1;
  });
  game.ranked = ordered.map((seat) => seat.id);
  const count = game.seats.length;
  game.result = {
    ranking: [...game.ranked],
    scores: Object.fromEntries(
      game.seats.map((seat) => [
        seat.id,
        seat.left ? 0 : (count - (seat.rank ?? count)) / (count - 1),
      ]),
    ),
    messages: Object.fromEntries(
      game.seats.map((seat) => [
        seat.id,
        seat.left ? '경기 중 나감' : `${String(seat.rank)}위 · ${String(seat.chips)}칩`,
      ]),
    ),
  };
  game.phase = 'finished';
  game.actor = null;
  game.pending = [];
  game.dealing = [];
  game.dueAt = undefined;
  touch(game);
}

// ── time ─────────────────────────────────────────────────────────────────────────────────────────────────────

interface Event {
  at: Millis;
  /** Order among events of the same time: a computer acts before a clock runs out. */
  order: number;
  run(): void;
}

/** The time-out step of a person: check when it may, fold otherwise. */
const defaultBet = (game: HiLoState, index: number): HiLoAction =>
  game.bet > at(game.seats, index).put ? { type: 'fold' } : { type: 'check' };

function closeEquations(game: HiLoState, time: Millis): void {
  for (const index of live(game)) {
    const seat = at(game.seats, index);
    if (!seat.submitted) seat.lost = true;
  }
  touch(game);
  // a seat without an equation lost its round; with no winner on either side the pot carries over
  reveal(game, time);
}

function events(game: HiLoState): Event[] {
  const out: Event[] = [];
  const due = game.dueAt ?? Infinity;
  if (game.phase === 'reveal') {
    out.push({
      at: due,
      order: 0,
      run: () => {
        afterReveal(game, due);
      },
    });
  } else if (game.phase === 'bet' || game.phase === 'discard') {
    const index = game.actor;
    if (index === null) return out;
    const seat = at(game.seats, index);
    if (seat.botAt !== undefined) {
      const when = seat.botAt;
      out.push({
        at: when,
        order: 0,
        run: () => {
          if (game.phase === 'discard')
            playDiscard(game, index, { type: 'discard', card: botDiscard(game, index) }, when);
          else botStep(game, index, when);
        },
      });
    }
    out.push({
      at: due,
      order: 1,
      run: () => {
        if (game.phase === 'discard') {
          const options = discardable(seat);
          playDiscard(
            game,
            index,
            { type: 'discard', card: at(options, options.length - 1).id },
            due,
          );
        } else playBet(game, index, defaultBet(game, index), due);
      },
    });
  } else if (game.phase === 'equation') {
    for (const index of live(game)) {
      const seat = at(game.seats, index);
      if (seat.submitted || seat.lost || seat.botAt === undefined) continue;
      const when = seat.botAt;
      out.push({
        at: when,
        order: 0 + index / 100,
        run: () => {
          const move = botSubmit(game, index);
          if (!move || playSubmit(game, index, move, when) !== true) {
            seat.lost = true;
            seat.botAt = undefined;
            touch(game);
            if (
              live(game).every(
                (other) => at(game.seats, other).submitted || at(game.seats, other).lost,
              )
            ) {
              reveal(game, when);
            }
          }
        },
      });
    }
    out.push({
      at: due,
      order: 1,
      run: () => {
        closeEquations(game, due);
      },
    });
  }
  return out;
}

/** A computer's betting step; an illegal choice falls back to the step's default. */
function botStep(game: HiLoState, index: number, time: Millis): void {
  const move = botBet(game, index);
  if (playBet(game, index, move, time) !== true)
    playBet(game, index, defaultBet(game, index), time);
}

/** Runs everything that came due by `now`, each at its own time, so a late call changes nothing but the clock. */
function catchUp(game: HiLoState, now: Millis): void {
  for (let guard = 0; guard < 10_000; guard += 1) {
    if (game.phase === 'finished') return;
    const due = events(game)
      .filter((event) => event.at <= now)
      .sort((a, b) => a.at - b.at || a.order - b.order)[0];
    if (!due) return;
    due.run();
  }
  throw new Error('hi-lo did not settle');
}

function play(game: HiLoState, index: number, action: unknown, now: Millis): string | true {
  const seat = game.seats[index];
  const move = (action ?? {}) as Partial<HiLoAction>;
  if (!seat || seat.left || !seat.dealt || seat.folded) return UNAVAILABLE;
  if (game.phase === 'bet') return playBet(game, index, move, now);
  if (game.phase === 'discard') return playDiscard(game, index, move, now);
  if (game.phase === 'equation') return playSubmit(game, index, move, now);
  return UNAVAILABLE;
}

function nextDeadline(game: HiLoState, now: Millis): Millis | null {
  if (game.phase === 'finished') return null;
  return nextAfter(
    now,
    events(game).map((event) => event.at),
  );
}

const stepOf = (game: HiLoState, now: Millis): Step<HiLoState> => ({
  state: game,
  deadline: nextDeadline(game, now),
});

function create(
  options: HiLoOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): HiLoState {
  if (seats.length < MIN_SEATS || seats.length > MAX_SEATS) {
    throw new RangeError(`하나와 스물 seats ${String(MIN_SEATS)} to ${String(MAX_SEATS)} players`);
  }
  const game: HiLoState = {
    rng: createRng(seed),
    botDifficulty: options.botDifficulty,
    phase: 'reveal',
    round: 0,
    turn: 0,
    seats: seats.map(({ name, bot, botDifficulty }, index) => ({
      id: seatId(index),
      name,
      bot,
      botDifficulty,
      chips: HI_LO.startChips,
      dealt: false,
      folded: false,
      put: 0,
      raised: false,
      hidden: null,
      open: [],
      ops: operatorCards(index),
      submitted: false,
      lost: false,
      equations: [],
    })),
    deck: [],
    pot: 0,
    betting: 1,
    bet: 0,
    cap: 0,
    pending: [],
    dealing: [],
    actor: null,
    last: null,
    ranked: [],
    log: [],
  };
  startRound(game, now);
  return game;
}

/** A seat that leaves folds at once; the table plays on without it. */
function depart(game: HiLoState, index: number, now: Millis): void {
  const seat = game.seats[index];
  if (!seat || game.result || seat.left) return;
  catchUp(game, now);
  if (game.phase === 'finished') return;
  seat.left = true;
  seat.botAt = undefined;
  if (!seat.dealt || seat.folded || game.phase === 'reveal') return;
  seat.folded = true;
  game.log.push(`${format(seat)} 나감`);
  game.pending = game.pending.filter((other) => other !== index);
  touch(game);
  if (settleByFold(game, now)) return;
  if (game.phase === 'bet' && game.actor === index) afterBetStep(game, now);
  else if (game.phase === 'discard' && game.actor === index) {
    const options = discardable(seat);
    playDiscard(game, index, { type: 'discard', card: at(options, options.length - 1).id }, now);
  } else if (
    game.phase === 'equation' &&
    live(game).every((other) => at(game.seats, other).submitted)
  ) {
    reveal(game, now);
  }
}

// ── the view ─────────────────────────────────────────────────────────────────────────────────────────────────

const control = (label: string, action: Record<string, unknown>) => ({ label, action });

/**
 * A seat's hidden card, marker and equations stay with their owner until the reveal; a folded seat's never appear. The
 * open cards and operator cards are public (GAMES-26).
 */
function view(game: HiLoState, viewer: Viewer): HiLoView {
  const me = viewer === 'spectator' ? undefined : game.seats[viewer];
  const done = game.phase === 'finished';
  const mine = me && me.dealt && !me.folded && !me.left && !done ? me : undefined;
  const actingNow = mine && game.actor === viewer;
  const groups: Record<string, unknown>[] = [];
  let toCall = 0;
  if (mine && actingNow && game.phase === 'bet') {
    toCall = Math.max(0, game.bet - mine.put);
    const controls: Record<string, unknown>[] = [];
    if (toCall === 0) controls.push(control('체크', { type: 'check' }));
    else {
      controls.push(control(`콜 ${String(toCall)}`, { type: 'call' }));
      controls.push(control('폴드', { type: 'fold' }));
    }
    const lowest = game.bet + 1;
    if (lowest <= game.cap) {
      controls.push(control(`${String(lowest)}칩으로 레이즈`, { type: 'raise', to: lowest }));
      if (game.cap > lowest)
        controls.push(control(`${String(game.cap)}칩으로 레이즈`, { type: 'raise', to: game.cap }));
    }
    groups.push({ label: '베팅', style: 'hi-lo-bet', keep: true, controls });
  }
  if (mine && actingNow && game.phase === 'discard') {
    groups.push({
      label: '버릴 카드',
      style: 'hi-lo-discard',
      keep: true,
      controls: discardable(mine).map((card) =>
        control(`${SYMBOL[card.kind] ?? ''} 버리기`, { type: 'discard', card: card.id }),
      ),
    });
  }
  const showAll = game.phase === 'reveal' || done;
  const last = game.last;
  const title = done
    ? '하나와 스물 결과'
    : `${String(game.round)}라운드 · ${
        game.phase === 'bet'
          ? `베팅 ${String(game.betting)}`
          : game.phase === 'discard'
            ? '카드 버리기'
            : game.phase === 'equation'
              ? '식 만들기'
              : '공개'
      }`;
  return {
    layout: 'hi-lo',
    title,
    phase: game.phase,
    dueAt: done ? undefined : game.dueAt,
    help: '하이는 20에, 로우는 1에 가까운 식이 이겨요. 카드를 모두 한 번씩 써서 식을 만들고, 곱하기·나누기를 먼저 계산해요. 베팅이 끝나면 하이·로우·스윙 중 하나를 몰래 고르고 90초 안에 식을 내요. 스윙은 두 쪽에서 모두 이겨야 판돈을 모두 가져요. 루트는 적용할 숫자 바로 앞에 놓으세요. 이긴 자리가 없으면 판돈은 다음 라운드로 넘어가요.',
    groups,
    results: game.log.slice(-3),
    table: {
      round: game.round,
      rounds: HI_LO.rounds,
      betting: game.betting,
      pot: game.pot,
      bet: game.bet,
      cap: game.cap,
      actor: game.actor,
      seats: game.seats.map((seat, index) => {
        const revealed = last?.seats.find((entry) => entry.id === seat.id);
        const own = seat === me;
        return {
          id: seat.id,
          name: format(seat),
          bot: seat.bot,
          chips: seat.chips,
          put: seat.put,
          dealt: seat.dealt,
          folded: seat.folded,
          left: seat.left,
          submitted: seat.dealt && !seat.folded && seat.submitted,
          open: seat.dealt ? seat.open : [],
          ops: seat.dealt ? seat.ops : [],
          // the hidden card shows to its owner, and to everyone at the reveal for a seat that stayed in
          hidden:
            own && seat.dealt && !done ? seat.hidden : showAll ? (revealed?.hidden ?? null) : null,
          hasHidden: seat.dealt && !seat.folded && seat.hidden !== null,
          marker: showAll ? (revealed?.marker ?? null) : own ? (seat.marker ?? null) : null,
          rank: done ? seat.rank : undefined,
          me: own,
          index,
        };
      }),
      me: mine && {
        index: viewer,
        hidden: mine.hidden,
        hand: heldOf(mine),
        toCall,
        canCheck: game.phase === 'bet' && actingNow === true && toCall === 0,
        minRaise: game.bet + 1,
        maxRaise: game.cap,
        discarding: game.phase === 'discard' && actingNow === true,
        submitted: mine.submitted,
        marker: mine.marker ?? null,
        equations: mine.equations.map((equation) => ({
          side: equation.side,
          text: equationText(equation.tokens),
          value: equation.value,
        })),
      },
      last: showAll ? last : null,
      ranked: done ? game.ranked : [],
    },
  };
}

/** A working copy of a stored state (ARCH-7); every call changes the copy only. */
const load = (state: HiLoState): HiLoState => cloneState(state);

const engine: GameEngine<HiLoState, unknown, HiLoView, HiLoOptions> & {
  result(state: HiLoState): ReturnType<typeof resultBySeat>;
} = {
  id: 'hi-lo',
  version: ENGINE_VERSION,
  create(options, seed, seats, now) {
    return stepOf(create(options, seed, seats, now), now);
  },
  act(state, seat, action, now) {
    const game = load(state);
    catchUp(game, now);
    const outcome = play(game, seat, action, now);
    if (outcome !== true) return { reason: outcome };
    catchUp(game, now);
    return stepOf(game, now);
  },
  advance(state, now) {
    const game = load(state);
    catchUp(game, now);
    return stepOf(game, now);
  },
  leave(state, seat, now) {
    const game = load(state);
    depart(game, seat, now);
    catchUp(game, now);
    return stepOf(game, now);
  },
  view,
  /** The settled result by seat index for the room. */
  result: (state) => resultBySeat(state.result, state.seats.length),
};

export default engine;
