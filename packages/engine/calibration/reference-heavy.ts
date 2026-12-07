// Heavy 13 reference player (GAMES-20): a scripted stand-in for an average player who has learned the rules.
// It decides only from its own seat's view: the three shared stands, its own rock and colour inventory, the chips and
// rocks revealed this round and the public record of placed rocks. It never reads another seat's inventory, acts only
// through the engine's own actions and shares no decision code with the computer seats.
// Ported from games/calibration/reference-heavy.mjs.
//
// Public rules it uses: rocks weigh 0–6 and chips are two red, two green, two blue and one rainbow per set; a set is
// spent over rounds 1–7 and refilled for rounds 8–14. Rainbow rocks are placed first, then heavier rocks, then seats
// clockwise from the first-player marker. A stand that reaches 13 topples onto the seat that placed the last rock.
//
// Rules
// - Rival rocks: each rival's unused rocks and chips are its starting set minus the rocks it has placed since the last
//   refill (the public record). A rival rock lands before its own when it is heavier, or equal and the rival comes
//   earlier from the first-player marker; it lands on a stand with the share of the rival's chips of that colour.
// - Choice (the intent "keep the stand farthest below 13 after its move"): for every rock and chip it holds, the
//   expected sum of its stand after its move is the stand's visible sum, plus its rock, plus the expected rival rocks
//   placed there before it. The part above 10 counts once more for every rock it would take, and a sum of 13 or more
//   counts 100 plus those rocks. It commits the rock and chip with the lowest value, lighter rock and lower colour
//   first on equal values. A rainbow chip takes its safest stand without rival rocks, plus 2 for spending the chip.
// - Placement: a coloured rock goes to its stand; when that stand would topple and it has not passed yet and someone
//   is still waiting, it passes. A rainbow rock goes to the shared stand with the lowest sum that stays below 13;
//   when none does, it passes if it can, else takes the stand with the fewest rocks.
// - A rock the table places for it (a coloured rock that can no longer pass) is left to the table.
// - Seeded noise: about 15% of decisions are a random legal choice among the ones listed above.

import { required } from '../src/games/shared/required.ts';
import type { Reference } from './harness.ts';
import { randomSource, seatId } from './random.ts';

export const noise = 0.15;
const capacity = 13;
const rainbow = 3;
const weights = [0, 1, 2, 3, 4, 5, 6];
const chipSet = [2, 2, 2, 1];
const refillRound = 8;
const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

/** The part of the Heavy 13 view the reference reads. */
export interface HeavyView {
  phase: string;
  round: number;
  firstId: string;
  activeId: string | null;
  forced?: boolean;
  order: string[];
  stacks: number[][];
  seats: {
    id: string;
    departed?: boolean;
    locked?: boolean;
    passed?: boolean;
    choice?: { weight: number; tint: number };
  }[];
  placed: { id: string; round: number; weight: number; tint: number }[];
  inventory: { cards: number[]; chips: number[] };
}

export type HeavyMove =
  | { action: 'select'; weight: number; tint: number }
  | { action: 'place'; stack: number }
  | { action: 'pass' };

interface Rival {
  id: string;
  cards: number[];
  chips: number[];
}

// Every rival's unused rocks and chips since the last refill, from the public record.
function rivalInventories(view: HeavyView, id: string): Rival[] {
  const since = view.round >= refillRound ? refillRound : 1;
  return view.seats
    .filter((seat) => !seat.departed && seat.id !== id)
    .map((seat) => {
      const spent = view.placed.filter((row) => row.id === seat.id && row.round >= since);
      return {
        id: seat.id,
        cards: weights.filter((weight) => !spent.some((row) => row.weight === weight)),
        chips: chipSet.map(
          (count, tint) => count - spent.filter((row) => row.tint === tint).length,
        ),
      };
    });
}

// A sum of 13 or more topples; above 10 the risk grows with the rocks it would take.
const risk = (projected: number, rocks: number): number =>
  projected >= capacity ? 100 + rocks : projected + Math.max(0, projected - 10) * (1 + rocks);

function standValue(
  view: HeavyView,
  rivals: Rival[],
  id: string,
  stand: number,
  weight: number,
): number {
  const order = view.seats.map((seat) => seat.id);
  const first = order.indexOf(view.firstId);
  const distance = (seat: string): number =>
    (order.indexOf(seat) - first + order.length) % order.length;
  let earlier = 0;
  for (const rival of rivals) {
    const chips = sum(rival.chips);
    if (!rival.cards.length || !chips) continue;
    const before = rival.cards.filter(
      (card) => card > weight || (card === weight && distance(rival.id) < distance(id)),
    );
    earlier += ((sum(before) / rival.cards.length) * (rival.chips[stand] ?? 0)) / chips;
  }
  const stack = view.stacks[stand] ?? [];
  const total = sum(stack);
  if (total + weight >= capacity) return risk(capacity, stack.length);
  return risk(total + weight + earlier, stack.length);
}

export function createHeavyDecision(id: string, seed: number) {
  const random = randomSource(seed);
  const noisy = (): boolean => random.int(1, 100) <= noise * 100;
  // Returns a move for the engine, or null when it has nothing to decide.
  return function move(view: HeavyView): HeavyMove | null {
    const self = view.seats.find((seat) => seat.id === id);
    if (!self) throw new Error(`seat ${id} is not at the table`);
    if (view.phase === 'select' && !self.locked) {
      const { cards, chips } = view.inventory;
      const options = cards.flatMap((weight) =>
        chips.flatMap((count, tint) =>
          count > 0 ? [{ action: 'select' as const, weight, tint }] : [],
        ),
      );
      if (noisy()) return random.pick(options);
      const rivals = rivalInventories(view, id);
      const value = ({ weight, tint }: { weight: number; tint: number }): number =>
        tint === rainbow
          ? Math.min(...[0, 1, 2].map((stand) => standValue(view, [], id, stand, weight))) + 2
          : standValue(view, rivals, id, tint, weight);
      const best = options
        .map((option) => ({ option, value: value(option) }))
        .sort((a, b) => a.value - b.value)[0];
      if (!best) throw new Error('no rock to commit');
      return best.option;
    }
    if (view.phase !== 'place' || view.activeId !== id || view.forced) return null;
    const { weight, tint } = self.choice ?? { weight: 0, tint: 0 };
    const stands = tint === rainbow ? [0, 1, 2] : [tint];
    const canPass = !self.passed && view.order.length > 1;
    const options: HeavyMove[] = [
      ...stands.map((stack) => ({ action: 'place' as const, stack })),
      ...(canPass ? [{ action: 'pass' as const }] : []),
    ];
    if (noisy()) return random.pick(options);
    const totals = view.stacks.map(sum);
    const safe = stands
      .filter((stand) => (totals[stand] ?? 0) + weight < capacity)
      .sort((a, b) => (totals[a] ?? 0) - (totals[b] ?? 0));
    if (safe.length) return { action: 'place', stack: required(safe[0], 'safe stand') };
    if (canPass) return { action: 'pass' };
    const fewest = stands
      .slice()
      .sort((a, b) => (view.stacks[a]?.length ?? 0) - (view.stacks[b]?.length ?? 0))[0];
    return { action: 'place', stack: required(fewest, 'a stand') };
  };
}

/** The reference of one seat: it acts as soon as its view offers a decision. */
export function createHeavyReference(seat: number, seed: number): Reference {
  const decide = createHeavyDecision(seatId(seat), seed);
  return {
    plan(view, now) {
      const move = decide(view as HeavyView);
      return move ? { at: now, move } : null;
    },
  };
}
