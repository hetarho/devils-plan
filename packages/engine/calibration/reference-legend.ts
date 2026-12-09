// Reference players of the legend games (GAMES-20, T303): scripted stand-ins for an average player who has learned the
// rules of 하나와 스물, 외로운 숫자 and 버티는 손. Each sees only `engine.view` of its own seat and shares no decision
// code with the computer seats: no import from `src/games/`, its own equation evaluator, its own odds, its own bids.
// Every tie is broken by its seeded random. Nothing here was picked to reach a target.
//
// 하나와 스물 (relative rank at a table of N)
// - Solving effort: it tries at most `TRIES` random legal equations from its cards on each side, a few dozen as a person
//   works out by hand, and keeps the closest one. With part of the cards it uses the numbers and as many operators as
//   fit, which is what it can still reach.
// - Betting: with its closest distance d it raises when d ≤ 1.5 (to a quarter of the cap above the bet), checks or
//   calls when d ≤ 4 and otherwise checks free, or folds when facing a bet and d > 6. It never reads rivals' cards.
// - 곱하기 discard: it throws the operator after which its sample reaches closest.
// - Marker: the side with the smaller distance; 스윙 only when both distances are ≤ 1.
//
// 외로운 숫자 (relative rank at a table of N)
// - It models each rival as keeping one of the cards it may still hold (1–8 minus its public used cards) uniformly,
//   or, once the put-out pairs are shown, one of its two shown cards with equal chance.
// - Value of keeping card c: P(c is kept by no rival) × P(no lower number is kept by exactly one rival) × (c + 1),
//   the points plus the 표식. It draws the two cards it puts out, and the card it keeps of the pair, at random with
//   chances in proportion to that value: a person does not play the same card in the same spot every time, and a
//   table of players who all took the largest value would void each other.
//
// 버티는 손 (relative rank at a table of N)
// - It counts its own budget from its own bids and the winner announcements, as a person keeps count.
// - It keeps the typical length of an auction from the announced winners' times (the winner's own hold under GAMES-28
//   r48: the last hand spends until it lets go, nobody else's time), starting from
//   its even pace of 31.6 s. Each auction it passes with chance 0.25, and also when it cannot afford 0.7 of that typical
//   length; otherwise it bids the typical length times a random factor between 0.7 and 1.5, at most 2.5 times its even
//   pace (budget over auctions left) and at most its budget, in tenths of a second.
//
// Seeded noise: on 15% of its turns each reference takes a random legal choice instead.

import type { Reference } from './harness.ts';
import { randomSource, seatId, type Random } from './random.ts';
import { createWallDecision, type WallView } from './reference-wall.ts';

export const noise = 0.15;
const TRIES = 40;

// ── 하나와 스물 ──────────────────────────────────────────────────────────────────────────────────────────────

interface HandCard {
  id: string;
  kind: 'number' | 'root' | 'plus' | 'minus' | 'multiply' | 'divide';
  value?: number;
}

/** The part of the 하나와 스물 view the reference reads. */
export interface HiLoRefView {
  phase: string;
  table: {
    actor: number | null;
    me?: {
      index: number;
      hand: HandCard[];
      toCall: number;
      canCheck: boolean;
      minRaise: number;
      maxRaise: number;
      discarding: boolean;
      submitted: boolean;
    };
    bet: number;
    cap: number;
  };
}

/** A value of tokens in the usual order: roots before their number, × and ÷ before + and −; null if invalid. */
function value(tokens: readonly HandCard[]): number | null {
  let index = 0;
  const operand = (): number | null => {
    let root = false;
    if (tokens[index]?.kind === 'root') {
      root = true;
      index += 1;
    }
    const card = tokens[index];
    if (card?.kind !== 'number' || card.value === undefined) return null;
    index += 1;
    return root ? Math.sqrt(card.value) : card.value;
  };
  const first = operand();
  if (first === null) return null;
  let total = 0;
  let sign = 1;
  let term = first;
  while (index < tokens.length) {
    const op = tokens[index]?.kind;
    index += 1;
    const next = operand();
    if (next === null) return null;
    if (op === 'multiply') term *= next;
    else if (op === 'divide') {
      if (next === 0) return null;
      term /= next;
    } else if (op === 'plus' || op === 'minus') {
      total += sign * term;
      sign = op === 'plus' ? 1 : -1;
      term = next;
    } else return null;
  }
  const result = total + sign * term;
  return Number.isFinite(result) ? result : null;
}

interface Sample {
  highTokens: HandCard[];
  lowTokens: HandCard[];
  high: number;
  low: number;
}

/** One random equation from the cards: all of them (`whole`) or the numbers and as many operators as fit. */
function sampleEquation(
  random: Random,
  cards: readonly HandCard[],
  whole: boolean,
): HandCard[] | null {
  const numbers = cards.filter((card) => card.kind === 'number');
  const roots = cards.filter((card) => card.kind === 'root');
  const ops = cards.filter((card) => ['plus', 'minus', 'multiply', 'divide'].includes(card.kind));
  const size = whole ? numbers.length : Math.min(numbers.length, ops.length + 1);
  if (size === 0) return null;
  if (whole && (ops.length !== size - 1 || roots.length > size)) return null;
  const picked = random.shuffle(numbers).slice(0, size);
  const between = random.shuffle(ops).slice(0, size - 1);
  const covered = new Set(
    random
      .shuffle(Array.from({ length: size }, (_, position) => position))
      .slice(0, whole ? roots.length : Math.min(roots.length, size)),
  );
  const tokens: HandCard[] = [];
  let used = 0;
  picked.forEach((number, position) => {
    const root = roots[used];
    if (covered.has(position) && root) {
      tokens.push(root);
      used += 1;
    }
    tokens.push(number);
    const op = between[position];
    if (op) tokens.push(op);
  });
  return tokens;
}

function solve(random: Random, cards: readonly HandCard[], whole: boolean): Sample | null {
  let high = Infinity;
  let low = Infinity;
  let bestHigh: HandCard[] | null = null;
  let bestLow: HandCard[] | null = null;
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    const tokens = sampleEquation(random, cards, whole);
    const result = tokens ? value(tokens) : null;
    if (!tokens || result === null) continue;
    if (Math.abs(result - 20) < high) {
      high = Math.abs(result - 20);
      bestHigh = tokens;
    }
    if (Math.abs(result - 1) < low) {
      low = Math.abs(result - 1);
      bestLow = tokens;
    }
  }
  if (!bestHigh || !bestLow) return null;
  return { highTokens: bestHigh, lowTokens: bestLow, high, low };
}

export function createHiLoReference(seat: number, seed: number): Reference {
  const random = randomSource(seed);
  return {
    plan(raw, now) {
      const view = raw as HiLoRefView;
      const me = view.table.me;
      if (!me) return null;
      if (view.phase === 'bet' && view.table.actor === seat) {
        const options: Record<string, unknown>[] = me.canCheck
          ? [{ type: 'check' }]
          : [{ type: 'call' }, { type: 'fold' }];
        if (me.minRaise <= me.maxRaise) options.push({ type: 'raise', to: me.minRaise });
        if (random.int(0, 99) < noise * 100) return { at: now, move: random.pick(options) };
        const sample = solve(random, me.hand, false);
        const near = sample ? Math.min(sample.high, sample.low) : Infinity;
        if (near <= 1.5 && me.minRaise <= me.maxRaise) {
          const to = Math.min(
            me.maxRaise,
            Math.max(me.minRaise, view.table.bet + Math.max(1, Math.round(view.table.cap / 4))),
          );
          return { at: now, move: { type: 'raise', to } };
        }
        if (me.canCheck) return { at: now, move: { type: 'check' } };
        return { at: now, move: { type: near > 6 ? 'fold' : 'call' } };
      }
      if (view.phase === 'discard' && me.discarding) {
        const options = me.hand.filter(
          (card) => card.kind === 'plus' || card.kind === 'minus' || card.kind === 'multiply',
        );
        let pick = random.pick(options);
        if (random.int(0, 99) >= noise * 100) {
          let best = Infinity;
          for (const option of random.shuffle(options)) {
            const rest = me.hand.filter((card) => card.id !== option.id);
            const sample = solve(random, rest, false);
            const near = sample ? Math.min(sample.high, sample.low) : Infinity;
            if (near < best) {
              best = near;
              pick = option;
            }
          }
        }
        return { at: now, move: { type: 'discard', card: pick.id } };
      }
      if (view.phase === 'equation' && !me.submitted) {
        const sample = solve(random, me.hand, true);
        if (!sample) return null;
        const ids = (tokens: readonly HandCard[]) => tokens.map((card) => card.id);
        if (random.int(0, 99) < noise * 100) {
          return random.int(0, 1)
            ? { at: now, move: { type: 'submit', marker: 'high', cards: ids(sample.highTokens) } }
            : { at: now, move: { type: 'submit', marker: 'low', cards: ids(sample.lowTokens) } };
        }
        if (sample.high <= 1 && sample.low <= 1) {
          return {
            at: now,
            move: {
              type: 'submit',
              marker: 'swing',
              high: ids(sample.highTokens),
              low: ids(sample.lowTokens),
            },
          };
        }
        return sample.high <= sample.low
          ? { at: now, move: { type: 'submit', marker: 'high', cards: ids(sample.highTokens) } }
          : { at: now, move: { type: 'submit', marker: 'low', cards: ids(sample.lowTokens) } };
      }
      return null;
    },
  };
}

// ── 외로운 숫자 ──────────────────────────────────────────────────────────────────────────────────────────────

const CARDS = [1, 2, 3, 4, 5, 6, 7, 8];

/** The part of the 외로운 숫자 view the reference reads. */
export interface LoneRefView {
  phase: string;
  table: {
    seats: { used: number[]; out?: [number, number] | null; rank?: number; me: boolean }[];
    me?: { hand: number[]; out: [number, number] | null; kept: number | null };
  };
}

/** Per-rival chance of keeping each card → the value of keeping `card` for the reference. */
function keepValues(rivals: readonly Map<number, number>[]): Map<number, number> {
  const alone = (card: number): number =>
    rivals.reduce((total, rival) => total * (1 - (rival.get(card) ?? 0)), 1);
  const exactlyOne = (card: number): number =>
    rivals.reduce((total, rival, index) => {
      const only = rivals.reduce(
        (product, other, at) => (at === index ? product : product * (1 - (other.get(card) ?? 0))),
        1,
      );
      return total + (rival.get(card) ?? 0) * only;
    }, 0);
  const values = new Map<number, number>();
  for (const card of CARDS) {
    let lowerFree = 1;
    for (const lower of CARDS.filter((other) => other < card)) lowerFree *= 1 - exactlyOne(lower);
    values.set(card, alone(card) * lowerFree * (card + 1));
  }
  return values;
}

/** One of the options at random, with chances in proportion to their weights (equal when all weigh nothing). */
function weighted<T>(random: Random, options: readonly T[], weight: (option: T) => number): T {
  const total = options.reduce((sum, option) => sum + Math.max(0, weight(option)), 0);
  if (total <= 0) return random.pick(options);
  let at = (random.int(0, 999_999) / 1_000_000) * total;
  for (const option of options) {
    at -= Math.max(0, weight(option));
    if (at < 0) return option;
  }
  return options[options.length - 1] as T;
}

export function createLoneReference(_seat: number, seed: number): Reference {
  const random = randomSource(seed);
  return {
    plan(raw, now) {
      const view = raw as LoneRefView;
      const me = view.table.me;
      if (!me || (view.phase !== 'out' && view.phase !== 'keep')) return null;
      const rivals = view.table.seats.filter((entry) => !entry.me && entry.rank === undefined);
      if (view.phase === 'out' && !me.out) {
        const models = rivals.map((rival) => {
          const holds = CARDS.filter((card) => !rival.used.includes(card));
          return new Map(holds.map((card) => [card, 1 / holds.length]));
        });
        const values = keepValues(models);
        const left = weighted(random, me.hand, (card) => values.get(card) ?? 0);
        const right = weighted(
          random,
          me.hand.filter((card) => card !== left),
          (card) => values.get(card) ?? 0,
        );
        if (random.int(0, 99) < noise * 100) {
          const [first, second] = random.shuffle(me.hand);
          if (first !== undefined && second !== undefined) {
            return { at: now, move: { type: 'putOut', left: first, right: second } };
          }
        }
        return { at: now, move: { type: 'putOut', left, right } };
      }
      if (view.phase === 'keep' && me.out && me.kept === null) {
        const models = rivals.map((rival) =>
          rival.out ? new Map(rival.out.map((card) => [card, 0.5])) : new Map<number, number>(),
        );
        const values = keepValues(models);
        const [first, second] = me.out;
        const keep =
          random.int(0, 99) < noise * 100
            ? random.pick([first, second])
            : weighted(random, [first, second], (card) => values.get(card) ?? 0);
        return { at: now, move: { type: 'keep', card: keep } };
      }
      return null;
    },
  };
}

// ── 버티는 손 ────────────────────────────────────────────────────────────────────────────────────────────────

const HOLD = { budgetMs: 600_000, auctions: 19, tenthMs: 100 };

/** The part of the 버티는 손 view the reference reads. */
export interface HoldRefView {
  phase: string;
  table: {
    auction: number;
    stage: string;
    countEndsAt?: number;
    seats: { id: string; me: boolean }[];
    me?: { holding: boolean };
    last: { auction: number; winner: string | null; tenths: number } | null;
  };
}

export function createHoldReference(_seat: number, seed: number): Reference {
  const random = randomSource(seed);
  let budget = HOLD.budgetMs;
  let counted = 0;
  let typical = HOLD.budgetMs / HOLD.auctions;
  let seen = 0;
  let plan: { auction: number; bidMs: number } | null = null;
  return {
    plan(raw, now) {
      const view = raw as HoldRefView;
      const { table } = view;
      const self = table.seats.find((entry) => entry.me);
      if (!self || !table.me) return null;
      // An announced result closes an auction: under GAMES-28 r48 the winner spent its own hold, which is the auction's
      // announced time, and any other bidder its own bid.
      const { last } = table;
      if (last && last.auction > counted) {
        counted = last.auction;
        if (last.winner !== null && last.tenths > 0) {
          seen += 1;
          typical += (last.tenths * HOLD.tenthMs - typical) / Math.min(seen + 1, 6);
        }
        if (plan?.auction === last.auction && plan.bidMs > 0) {
          budget -= last.winner === self.id ? last.tenths * HOLD.tenthMs : plan.bidMs;
          budget = Math.max(0, budget);
        }
      }
      if (view.phase !== 'auction') return null;
      if (plan?.auction !== table.auction) {
        const left = HOLD.auctions - table.auction + 1;
        const pace = budget / left;
        const wish = typical * (0.7 + random.int(0, 80) / 100);
        const raw =
          random.int(0, 99) < 25 || budget < typical * 0.7 ? 0 : Math.min(wish, 2.5 * pace);
        const bidMs = Math.min(budget, Math.floor(raw / HOLD.tenthMs) * HOLD.tenthMs);
        plan = {
          auction: table.auction,
          bidMs: random.int(0, 99) < noise * 100 && random.int(0, 1) ? 0 : bidMs,
        };
      }
      if (plan.bidMs <= 0) return null;
      if (table.stage === 'gather' && !table.me.holding) {
        return { at: now, move: { type: 'hold' } };
      }
      if (table.me.holding && table.countEndsAt !== undefined) {
        return { at: table.countEndsAt + plan.bidMs, move: { type: 'release' } };
      }
      return null;
    },
  };
}

// ── 벽바둑 (시즌 2 규칙) ─────────────────────────────────────────────────────────────────────────────────────

/**
 * The Wall Go reference on the season 2 move set: it plays the move and wall rules of `reference-wall.ts` and never
 * spends its break, which a person who has just learned the rules seldom does; it breaks only when no other move is
 * legal. The break is therefore not part of what the simulation measures.
 */
export function createClassicWallReference(seat: number, seed: number): Reference {
  const decide = createWallDecision(seed);
  const id = seatId(seat);
  return {
    plan(view, now) {
      const own = view as WallView;
      if (own.activeId !== id) return null;
      const plain = own.moves.filter((move) => !move.break);
      return { at: now, move: decide(plain.length ? { ...own, moves: plain } : own, id) };
    },
  };
}
