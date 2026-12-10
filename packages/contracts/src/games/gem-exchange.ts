import { z } from 'zod';

// Gem Black Market (packages/engine/src/games/gem-exchange.ts): the moves a seat sends and the table view it gets.
// The keys are the legacy ones (games/matches/economy-gems.mjs), so a saved screen of the old site reads the same.

const position = z.int().min(0).max(3);

/** One move: a sealed auction bid, a peek at a market slot, an exchange, or the round confirmation. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('bid'), amount: z.int().min(0) }),
  z.object({ type: z.literal('confirm') }),
  z.object({ type: z.literal('inspect'), position }),
  z.object({ type: z.literal('trade-seat'), target: z.string() }),
  z.object({ type: z.literal('trade-market'), position }),
]);
export type Action = z.infer<typeof action>;

/** The move a control or a drop target sends when pressed. */
const press = z.object({
  type: z.string(),
  amount: z.int().optional(),
  position: z.int().optional(),
  target: z.string().optional(),
});

const card = z.object({ kind: z.int().min(0).max(4), value: z.int() });

/** A tile of a board; `drag` and `drop` mark a card that can be moved and a place it can be dropped on. */
const cell = z.object({
  text: z.string(),
  detail: z.string().nullish(),
  tone: z.string().optional(),
  action: press.optional(),
  drag: z.object({ type: z.string() }).optional(),
  drop: press.optional(),
});

const board = z.object({
  label: z.string(),
  columns: z.int().positive(),
  cells: z.array(cell),
  style: z.string().optional(),
});

const control = z.object({
  label: z.string(),
  action: press.optional(),
  detail: z.string().optional(),
  tone: z.string().optional(),
});

/** What a seat has seen of a card: where, which card, at which exchange and how. */
const sighting = z.object({
  seat: z.string().optional(),
  position: z.int().optional(),
  kind: z.int(),
  value: z.int(),
  step: z.int(),
  how: z.string(),
});

/** The picture table of the gem market screen: the same facts as the boards, as data. */
const table = z.object({
  round: z.int(),
  limit: z.int(),
  pass: z.int(),
  auction: z.int(),
  turnOf: z.string().nullable(),
  me: z
    .object({
      pieces: z.int(),
      canBid: z.boolean(),
      card: card.nullable(),
      isTurn: z.boolean(),
      canMarket: z.boolean(),
      canInspect: z.boolean(),
      confirmed: z.boolean(),
      buddy: z.string().nullable(),
      notes: z.array(z.string()),
      seen: z.array(sighting),
    })
    .nullable(),
  market: z.array(z.object({ card: card.nullable() })),
  seats: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      order: z.int(),
      points: z.int(),
      pieces: z.int(),
      lead: z.boolean(),
      left: z.boolean(),
      bidder: z.boolean(),
      sealed: z.boolean(),
      card: card.nullable(),
      earn: z.int().nullable(),
      bonus: z.int(),
      piece: z.boolean(),
    }),
  ),
  history: z.array(
    z.object({
      text: z.string(),
      pass: z.int(),
      actor: z.string(),
      target: z.string().optional(),
      position: z.int().optional(),
    }),
  ),
  deck: z.array(z.array(z.int())).nullable(),
  finals: z
    .array(
      z.object({
        id: z.string(),
        source: z.string(),
        total: z.int(),
        left: z.boolean(),
        points: z.int(),
        sourcePoints: z.int(),
      }),
    )
    .nullable(),
});

export type Table = z.infer<typeof table>;

/** The table a seat sees: the market, the seats' public cards, its own card and notebook, and the final standing. */
export const view = z.object({
  table,
  title: z.string(),
  phase: z.enum(['bid', 'trade', 'round-end', 'finished']),
  dueAt: z.number(),
  boards: z.array(board),
  groups: z.array(z.object({ label: z.string(), controls: z.array(control) })),
  help: z.string(),
});
export type View = z.infer<typeof view>;
