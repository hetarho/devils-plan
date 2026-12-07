import { z } from 'zod';

// Mystery Market (packages/engine/src/games/market.ts): the orders a seat sends and the table view it gets.
// The keys are the legacy ones (games/matches/economy-market.mjs), so a saved screen of the old site reads the same.

const stock = z.int().min(0).max(6);

/** One order or desk move. A stock is chosen by its index; a quantity runs from 1 to 10,000,000 shares. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('exchange') }),
  z.object({ type: z.literal('focus'), stock }),
  z.object({ type: z.literal('order'), stock, side: z.enum(['buy', 'sell']) }),
  z.object({ type: z.literal('research'), stock }),
  z.object({ type: z.literal('seal'), stock }),
  z.object({ type: z.literal('buy'), stock, count: z.int().min(1).max(10000000) }),
  z.object({ type: z.literal('sell'), stock, count: z.int().min(1).max(10000000) }),
]);
export type Action = z.infer<typeof action>;

/** The move a control or a stock tile sends when pressed. */
const press = z.object({
  type: z.string(),
  stock: stock.optional(),
  side: z.enum(['buy', 'sell']).optional(),
  count: z.int().optional(),
});

/** A tile of a board. The text figures are drawn as they are; `action` is what pressing it sends. */
const cell = z.object({
  text: z.string(),
  detail: z.string().nullish(),
  tone: z.string().optional(),
  action: press.optional(),
  appearance: z.string().optional(),
  caption: z.string().optional(),
  symbol: z.string().optional(),
  sold: z.string().optional(),
  badge: z.string().optional(),
  ariaLabel: z.string().optional(),
  role: z.string().optional(),
});

const board = z.object({
  label: z.string(),
  columns: z.int().positive(),
  cells: z.array(cell),
  style: z.string().optional(),
  keep: z.boolean().optional(),
  role: z.string().optional(),
});

const control = z.object({
  label: z.string(),
  action: press.optional(),
  detail: z.string().optional(),
  tone: z.string().optional(),
  disabled: z.boolean().optional(),
});

/** The table a seat sees: quotes, the rules opened so far, its own account and order window, and the ranking. */
export const view = z.object({
  title: z.string(),
  layout: z.literal('market'),
  phase: z.enum(['trade', 'finished']),
  dueAt: z.number().nullable().optional(),
  boards: z.array(board),
  groups: z.array(z.object({ label: z.string(), style: z.string(), controls: z.array(control) })),
  entry: z
    .object({
      label: z.string(),
      type: z.literal('number'),
      min: z.int(),
      max: z.int(),
      value: z.int(),
      action: press,
      field: z.literal('count'),
      submitLabel: z.string(),
    })
    .optional(),
  help: z.string(),
});
export type View = z.infer<typeof view>;
