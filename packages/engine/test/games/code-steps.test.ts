import { describe, expect, it } from 'vitest';
import { createCodeReference } from '../../calibration/reference-cards-memory.ts';
import engine, { type CodeCard, type CodeRule } from '../../src/games/secret-code.ts';
import { GAME_LEVEL_IDS } from '../../src/levels.ts';
import { isRejection } from '../../src/types.ts';
import { SLOW_TIMEOUT } from '../timing.ts';

// Secret Code steps (T214, GAMES-10): letter numbering, the deck per step, each step's clue mix and exactly one
// fitting set. The brute force below shares no code with the engine: it reads each rule's kind and parameters.
type State = Parameters<typeof engine.act>[0];
const SEEDS = 300;
const NOW = 1796601600000;

function deal(step: string, seed: number): State {
  const created = engine.create(
    { difficulty: step, rounds: 1 },
    seed,
    [
      { name: 'a', bot: false },
      { name: 'b', bot: false },
    ],
    NOW,
  );
  if (isRejection(created)) throw new Error(created.reason);
  return created.state;
}

const COLOUR_NAMES = ['황동색', '보라색', '청록색', '파란색', '붉은색'];
const FORM_GLYPHS = ['◆', '●', '▲', '■', '⬟'];

function measure(kind: string, [a, b, c, d]: CodeCard[]): number {
  const numbers = [a, b, c, d].map((card) => card?.number ?? NaN);
  const [low = NaN, second = NaN, third = NaN, high = NaN] = numbers;
  if (kind === 'sum') return low + second + third + high;
  if (kind === 'gap') return high - low;
  if (kind === 'odd') return numbers.filter((number) => number % 2 === 1).length;
  if (kind === 'colours') return new Set([a, b, c, d].map((card) => card?.color)).size;
  if (kind === 'forms') return new Set([a, b, c, d].map((card) => card?.form)).size;
  if (kind === 'middle') return second + third;
  if (kind === 'product') return low * high;
  if (kind === 'ends') return low + high;
  throw new Error(`unknown measure ${kind}`);
}

function fits(rule: CodeRule, cards: CodeCard[]): boolean {
  const card = cards[rule.at ?? 0];
  if (!card) throw new Error('no card');
  if (rule.kind === 'colour') return COLOUR_NAMES[card.color] === rule.value;
  if (rule.kind === 'form') return FORM_GLYPHS[card.form] === rule.value;
  if (rule.kind === 'number') return card.number === rule.value;
  if (rule.kind === 'share') {
    const key = (one: CodeCard): number => (rule.trait === 'colour' ? one.color : one.form);
    const count = (value: number): number => cards.filter((one) => key(one) === value).length;
    const counts = cards.map((one) => count(key(one)));
    const own = count(key(card));
    return rule.order === 'most'
      ? own === Math.max(...counts) && Math.min(...counts) < own
      : own === Math.min(...counts) && Math.max(...counts) > own;
  }
  const value = measure(rule.kind, cards);
  if (rule.op === 'le') return value <= Number(rule.bound);
  if (rule.op === 'ge') return value >= Number(rule.bound);
  return value === rule.value;
}

function fittingSets(deck: CodeCard[], rules: CodeRule[]): string[] {
  const found: string[] = [];
  const sorted = [...deck].sort((x, y) => x.number - y.number);
  const n = sorted.length;
  for (let a = 0; a < n; a += 1)
    for (let b = a + 1; b < n; b += 1)
      for (let c = b + 1; c < n; c += 1)
        for (let d = c + 1; d < n; d += 1) {
          const cards = [a, b, c, d].flatMap((index) => sorted.slice(index, index + 1));
          if (rules.every((rule) => fits(rule, cards))) {
            found.push(
              cards
                .map((card) => card.id)
                .sort()
                .join(''),
            );
          }
        }
  return found;
}

const isPosition = (rule: CodeRule): boolean => ['colour', 'form', 'number'].includes(rule.kind);
const isInequality = (rule: CodeRule): boolean => rule.op === 'le' || rule.op === 'ge';

describe('secret-code steps (GAMES-10)', () => {
  const layouts = Object.fromEntries(
    GAME_LEVEL_IDS.map((step) => [
      step,
      Array.from({ length: SEEDS }, (_, index) => deal(step, 1000 + index).layout),
    ]),
  );

  it('numbers every card by its letter and deals 12, 18, 26, 26 and 26 cards', () => {
    GAME_LEVEL_IDS.forEach((step, index) => {
      for (const { deck } of layouts[step] ?? []) {
        expect(deck).toHaveLength([12, 18, 26, 26, 26][index] ?? 0);
        for (const card of deck) expect(card.number).toBe(card.id.charCodeAt(0) - 64);
      }
    });
  });

  // 300 decks of 26 cards are 4.5 million sets to try, about 4 s a step: past the 5 s default in a full suite.
  it.each(GAME_LEVEL_IDS)(
    'leaves exactly one fitting set at step %s over 300 seeds',
    (step) => {
      for (const { deck, rules, solution } of layouts[step] ?? []) {
        expect(fittingSets(deck, rules)).toEqual([solution]);
      }
    },
    SLOW_TIMEOUT,
  );

  it('gives one clue per measure, never an equality and a bound on the same value', () => {
    for (const step of GAME_LEVEL_IDS) {
      for (const { rules } of layouts[step] ?? []) {
        const measures = rules.filter((rule) => !isPosition(rule) && rule.kind !== 'share');
        expect(new Set(measures.map((rule) => rule.kind)).size).toBe(measures.length);
      }
    }
  });

  it('gives each step its clue mix', () => {
    const positions = (step: string): number =>
      (layouts[step] ?? []).reduce(
        (total, { rules }) => total + rules.filter(isPosition).length,
        0,
      );
    for (const { rules } of layouts['1'] ?? []) {
      // One card's number shown: the lowest; no other position clue.
      expect(rules.filter(isPosition)).toEqual([
        expect.objectContaining({ kind: 'number', at: 0 }),
      ]);
      expect(rules.some(isInequality)).toBe(false);
    }
    for (const step of ['2', '3']) {
      expect(positions(step)).toBeGreaterThan(0);
      for (const { rules } of layouts[step] ?? []) expect(rules.some(isInequality)).toBe(false);
    }
    for (const { rules } of layouts['2'] ?? []) {
      expect(rules.some((rule) => rule.kind === 'number')).toBe(false);
    }
    for (const { rules } of layouts['4'] ?? []) {
      expect(rules.filter(isInequality).length).toBeGreaterThanOrEqual(1);
    }
    expect(positions('4')).toBeLessThan(positions('3'));
    for (const { rules } of layouts['5'] ?? []) {
      expect(rules.length).toBeGreaterThanOrEqual(5);
      expect(rules.length).toBeLessThanOrEqual(6);
      expect(rules.some(isPosition)).toBe(false);
      expect(
        rules.some(
          (rule) =>
            isInequality(rule) && ['sum', 'gap', 'product', 'ends', 'middle'].includes(rule.kind),
        ),
      ).toBe(true);
      expect(rules.some((rule) => rule.kind === 'share')).toBe(true);
    }
  });

  it('reads step 5 clues in natural Korean (three seeds)', () => {
    const labels = (layouts['5'] ?? [])
      .slice(0, 3)
      .map(({ rules }) => rules.map((rule) => `${rule.label}: ${String(rule.value)}`));
    expect(labels).toMatchSnapshot();
  });

  // The GAMES-20 reference reads each clue's kind from its own view; it misses on purpose 10% of problems.
  it.each(GAME_LEVEL_IDS)(
    'lets the calibration reference solve step %s from its view',
    (step) => {
      let right = 0;
      const tries = 40;
      for (let seed = 0; seed < tries; seed += 1) {
        const dealt = deal(step, 5000 + seed);
        const reference = createCodeReference(0, seed);
        const buzz = reference.plan(engine.view(dealt, 0), NOW);
        expect(buzz?.move).toEqual({ type: 'buzz' });
        const buzzed = engine.act(dealt, 0, { type: 'buzz' }, NOW);
        if (isRejection(buzzed)) throw new Error(buzzed.reason);
        const said = reference.plan(engine.view(buzzed.state, 0), NOW);
        if ((said?.move as { value?: unknown } | null)?.value === dealt.layout.solution) right += 1;
      }
      expect(right).toBeGreaterThanOrEqual(tries * 0.8);
    },
    60000,
  );
});
