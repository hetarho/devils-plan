// 하나와 스물 cards and equations (GAMES-26): the deck, what an equation is worth and how two equations compare.

import { at } from '../shared/required.ts';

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

export type Side = 'high' | 'low';

const TARGET: Record<Side, number> = { high: HI_LO.highTarget, low: HI_LO.lowTarget };
const OPERATORS: readonly string[] = ['plus', 'minus', 'multiply', 'divide'];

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
export const operatorCards = (index: number): Card[] =>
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

export const SYMBOL: Record<string, string> = {
  plus: '+',
  minus: '−',
  multiply: '×',
  divide: '÷',
  root: '√',
};

/** An equation as text: `√9 + 4 × 2`. */
export const equationText = (tokens: readonly Card[]): string =>
  tokens.map((card) => (card.kind === 'number' ? String(card.value) : SYMBOL[card.kind])).join(' ');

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

export const distanceOf = (side: Side, value: number) => Math.abs(value - TARGET[side]);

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

export interface Contender {
  seat: number;
  side: Side;
  distance: number;
  key: [number, number];
  swing: boolean;
}

/** Negative when `a` beats `b`: the closer distance, then the card key. */
export function compare(a: Contender, b: Contender): number {
  if (Math.abs(a.distance - b.distance) > HI_LO.epsilon) return a.distance < b.distance ? -1 : 1;
  if (a.key[0] !== b.key[0]) return a.key[0] > b.key[0] ? -1 : 1;
  if (a.key[1] !== b.key[1]) return a.key[1] > b.key[1] ? -1 : 1;
  return 0;
}

/** The contenders nobody beats: one, or several that tie all the way. */
export function topOf(pool: readonly Contender[]): Contender[] {
  let best: Contender[] = [];
  for (const entry of pool) {
    const head = best[0];
    const order = head ? compare(entry, head) : -1;
    if (order < 0) best = [entry];
    else if (order === 0) best.push(entry);
  }
  return best;
}
