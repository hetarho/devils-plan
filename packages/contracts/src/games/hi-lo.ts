import { z } from 'zod';
import { controlGroupSchema } from '../match-view.ts';

// 하나와 스물 (packages/engine/src/games/hi-lo.ts): the moves a seat sends and the match view it gets.
// A seat's hidden card, marker and equations reach only that seat until the round's reveal (GAMES-26).

const ids = z.array(z.string());

/** Bet, discard a 곱하기 round's card, or submit a marker with one equation (two for 스윙) as ordered card ids. */
export const action = z.union([
  z.object({ type: z.literal('check') }),
  z.object({ type: z.literal('call') }),
  z.object({ type: z.literal('fold') }),
  z.object({ type: z.literal('raise'), to: z.unknown() }),
  z.object({ type: z.literal('discard'), card: z.string() }),
  z.object({ type: z.literal('submit'), marker: z.enum(['high', 'low']), cards: ids }),
  z.object({ type: z.literal('submit'), marker: z.literal('swing'), high: ids, low: ids }),
]);
export type Action = z.infer<typeof action>;

const card = z.union([
  z.object({
    id: z.string(),
    kind: z.literal('number'),
    value: z.int().min(0).max(10),
    tier: z.enum(['black', 'bronze', 'silver', 'gold']),
  }),
  z.object({
    id: z.string(),
    kind: z.enum(['root', 'multiply', 'plus', 'minus', 'divide']),
  }),
]);

const seat = z.looseObject({
  id: z.string(),
  name: z.string(),
  chips: z.int().nonnegative(),
  put: z.int().nonnegative(),
  folded: z.boolean(),
  open: z.array(card),
  ops: z.array(card),
  /** Present for the viewer's own seat, and for every seat that stayed in once the round is revealed. */
  hidden: card.nullable(),
  marker: z.enum(['high', 'low', 'swing']).nullable(),
  rank: z.int().optional(),
});

/** The table every viewer sees; `me` holds the viewer's own cards and equations and is absent for a spectator. */
export const view = z.object({
  layout: z.literal('hi-lo'),
  phase: z.enum(['bet', 'discard', 'equation', 'reveal', 'finished']),
  title: z.string(),
  dueAt: z.number().optional(),
  help: z.string(),
  groups: z.array(controlGroupSchema),
  results: z.array(z.string()),
  table: z.looseObject({
    round: z.int(),
    rounds: z.int(),
    betting: z.int(),
    pot: z.int().nonnegative(),
    bet: z.int().nonnegative(),
    cap: z.int().nonnegative(),
    actor: z.int().nullable(),
    seats: z.array(seat),
    me: z
      .looseObject({
        index: z.int(),
        hidden: card.nullable(),
        hand: z.array(card),
        toCall: z.int().nonnegative(),
        canCheck: z.boolean(),
        submitted: z.boolean(),
        marker: z.enum(['high', 'low', 'swing']).nullable(),
      })
      .optional(),
    /** The revealed round: every equation and marker, and what each seat won. */
    last: z.unknown(),
    ranked: z.array(z.string()),
  }),
});
export type View = z.infer<typeof view>;
