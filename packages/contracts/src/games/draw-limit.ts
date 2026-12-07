import { z } from 'zod';
import { boardSchema, cellSchema, controlGroupSchema, entrySchema } from '../match-view.ts';

// HIT, STAY (packages/engine/src/games/draw-limit.ts): the moves a seat sends and the table view it gets.
// The keys are the legacy ones (games/matches/economy-hit.mjs), so a saved screen of the old site reads the same.

/** One move: turn a card face up, bet or raise to a total, call, fold, take a card, or stay. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('reveal'), index: z.int().min(0).max(2) }),
  z.object({ type: z.literal('raise'), amount: z.int().min(1) }),
  z.object({ type: z.literal('call') }),
  z.object({ type: z.literal('fold') }),
  z.object({ type: z.literal('hit') }),
  z.object({ type: z.literal('stay') }),
]);
export type Action = z.infer<typeof action>;

/** A seat's cards as pictures: a face the viewer may read, or null for a card turned down. */
const cards = z.array(z.object({ face: z.string().nullable(), drawn: z.boolean() }));

/** The seat marker of the table: chips, the dealer button, the turn, and the hand's standing. */
const seat = z.object({
  name: z.string(),
  chips: z.int(),
  me: z.boolean(),
  dealer: z.boolean(),
  turn: z.boolean(),
  state: z.enum(['', 'left', 'out', 'folded', 'choosing', 'chosen', 'stayed']),
  bet: z.int(),
  sum: z.int().optional(),
  place: z.int().optional(),
  award: z.int().optional(),
});

/** A tile of a board; the table's tiles also carry the seat's cards and marker. */
const tile = cellSchema.extend({
  cards: cards.optional(),
  seat: seat.optional(),
});

const phase = z.enum(['reveal-card', 'bid-before', 'draw', 'bid-after', 'settle', 'finished']);

/** The table a seat sees: the limit, the pot, every seat's chips and the cards its viewer may read. */
export const view = z.object({
  title: z.string(),
  phase,
  dueAt: z.number(),
  boards: z.array(boardSchema.extend({ cells: z.array(tile), keep: z.boolean().optional() })),
  groups: z.array(controlGroupSchema),
  entry: entrySchema.optional(),
  layout: z.literal('hit'),
  /** How the hand ended: who won what, and whether the hands were shown. */
  outcome: z
    .object({
      contested: z.boolean(),
      bound: z.int(),
      split: z.boolean(),
      winners: z.array(z.object({ seat: z.int(), name: z.string(), award: z.int() })),
    })
    .optional(),
  help: z.string(),
});
export type View = z.infer<typeof view>;
