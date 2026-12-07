// Russian Roulette reference player (GAMES-20): a scripted stand-in for an average player who has learned the rules.
// It sees only its own seat's view: public actions, its own private results and its own credits. It shares no
// decision code with the computer seats. Ported from games/calibration/reference-roulette.mjs.
//
// Rules
// - Knowledge: it remembers every penalty or safe tile shown by a public check, by its own private checks and by its
//   own exchanges. It cannot see another seat's private check or exchange, so it keeps what it knew.
// - Escape: use a rotation or an exchange only when a check showed a penalty at its own tile. Turn the ring by the
//   cheapest step that does not land on a known penalty, preferring a known safe tile. When it cannot pay for such a
//   turn, deposit up to three credits into the shared pool and name its tile with a neighbour not known as a penalty.
// - Inspect: while it holds more than half its starting credits, check publicly, preferring the pair that starts at
//   the tile it sits on, then the nearest pair with a tile it has not seen.
// - Otherwise take the cheapest action: a public check of its own tile when that tile is unseen, else a one-credit
//   deposit naming a pair away from its tile.
// - When its deposit fills the pool, it names the escape pair on a known penalty, else the pair away from its tile.
// - Seeded noise: about 15% of turns take a random affordable action instead.

import type { Reference } from './harness.ts';
import { randomSource, seatId } from './random.ts';

export const noise = 0.15;
const startingCredits = 16;

interface LogEvent {
  actor?: string;
  swapped?: boolean;
  pair?: number[];
  tiles?: { tile: number; penalty: boolean }[];
}

/** The part of the roulette view the reference reads. */
export interface RouletteView {
  activeId: string | null;
  tileCount: number;
  credits: number;
  choosing?: boolean;
  seats: { id: string; tile: number }[];
  log: LogEvent[];
}

export interface RouletteMove {
  tool: string;
  tile?: number;
  amount?: number;
}

function knowledge(view: RouletteView, id: string): Map<number, boolean> {
  const known = new Map<number, boolean>();
  for (const event of view.log) {
    for (const { tile, penalty } of event.tiles ?? []) known.set(tile - 1, penalty);
    if (event.actor === id && event.swapped && event.pair) {
      const [first, second] = event.pair.map((tile) => tile - 1) as [number, number];
      const a = known.get(first);
      const b = known.get(second);
      known.delete(first);
      known.delete(second);
      if (b !== undefined) known.set(first, b);
      if (a !== undefined) known.set(second, a);
    }
  }
  return known;
}

export function createRouletteDecision(seed: number) {
  const random = randomSource(seed);
  return function decide(view: RouletteView, id: string): RouletteMove {
    const size = view.tileCount;
    const known = knowledge(view, id);
    const own = view.seats.find((seat) => seat.id === id);
    if (!own) throw new Error(`seat ${id} is not on the ring`);
    const mine = own.tile - 1;
    const at = (offset: number): number => (mine + offset + size) % size;
    const { credits } = view;
    // The exchange pair that moves its own tile onto a neighbour, or one that leaves its tile alone.
    const escapePair = (): number =>
      known.get(at(1)) !== true ? mine : known.get(at(-1)) !== true ? at(-1) : mine;
    const quietPair = at(2);
    const onPenalty = known.get(mine) === true;
    if (view.choosing) return { tool: 'swap', tile: onPenalty ? escapePair() : quietPair };

    if (random.int(0, 99) < noise * 100) {
      const options = [
        { tool: 'public', tile: random.int(0, size - 1), cost: 1 },
        { tool: 'private', tile: random.int(0, size - 1), cost: 2 },
        { tool: 'rotate1', cost: 3 },
        { tool: 'rotate2', cost: 4 },
        {
          tool: 'swap',
          tile: random.int(0, size - 1),
          amount: random.int(1, Math.min(3, credits)),
          cost: 1,
        },
      ].filter((option) => option.cost <= credits);
      const { tool, tile, amount } = random.pick(options);
      return { tool, ...(tile !== undefined && { tile }), ...(amount !== undefined && { amount }) };
    }

    if (onPenalty) {
      // Turning the ring by s steps moves every seat s tiles back.
      const turns = [
        { tool: 'rotate1', steps: 1, cost: 3 },
        { tool: 'rotate2', steps: 2, cost: 4 },
      ].filter((turn) => turn.cost <= credits && known.get(at(-turn.steps)) !== true);
      const turn = turns.find((option) => known.get(at(-option.steps)) === false) ?? turns[0];
      if (turn) return { tool: turn.tool };
      return { tool: 'swap', tile: escapePair(), amount: Math.min(3, credits) };
    }
    if (credits > startingCredits / 2) {
      const unseen = [0, 1, -1, 2, -2, 3]
        .map(at)
        .find((tile) => !known.has(tile) || !known.has((tile + 1) % size));
      return { tool: 'public', tile: unseen ?? mine };
    }
    if (!known.has(mine)) return { tool: 'public', tile: mine };
    return { tool: 'swap', tile: quietPair, amount: 1 };
  };
}

/** The reference of one seat: it acts as soon as its seat is the active one. */
export function createRouletteReference(seat: number, seed: number): Reference {
  const decide = createRouletteDecision(seed);
  const id = seatId(seat);
  return {
    plan(view, now) {
      const own = view as RouletteView;
      return own.activeId === id ? { at: now, move: decide(own, id) } : null;
    },
  };
}
