// 하나와 스물 computer players (GAMES-11, GAMES-26): the level table and what a computer does at each step.

import { at } from '../shared/required.ts';
import { botLevel, levelTable } from '../../bots.ts';
import { int, type RngState } from '../../rng.ts';
import { allEquations, distanceOf, HI_LO, type Card, type Equation, type Side } from './cards.ts';
import { discardable, heldOf, type HiLoAction, type HiLoSeat, type HiLoState } from './model.ts';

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
export const THINK_MS = levelTable({
  beginner: 2400,
  easy: 1900,
  normal: 1400,
  hard: 1000,
  expert: 700,
});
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
export function botDiscard(game: HiLoState, index: number): string {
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
export function botBet(game: HiLoState, index: number): HiLoAction {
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
export function botSubmit(game: HiLoState, index: number): HiLoAction | null {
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
