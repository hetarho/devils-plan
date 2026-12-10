import { z } from 'zod';

// Auction Bingo (packages/engine/src/games/auction-mosaic.ts): the moves a seat sends and the table view it gets.
// The keys are the legacy ones (games/matches/economy-auction.mjs), so a saved screen of the old site reads the same.

const shape = z.int().min(0).max(2);

/** One move: name a shape, move a coin into or out of the bid tray, seal the bid, buy a coin with a piece, or give up. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('tag'), shape }),
  z.object({ type: z.literal('coin'), coin: z.int().min(0) }),
  z.object({ type: z.literal('load'), coin: z.int().min(0) }),
  z.object({ type: z.literal('bid') }),
  z.object({ type: z.literal('pass') }),
  z.object({ type: z.literal('redeem') }),
]);
export type Action = z.infer<typeof action>;

/** The move a control, a tile or a drop target sends when pressed. */
const press = z.object({
  type: z.string(),
  shape: z.int().optional(),
  coin: z.int().optional(),
});

/** A tile of a board; `drag` and `drop` mark a coin that can be moved and the tray it can be dropped on. */
const cell = z.object({
  text: z.string(),
  detail: z.string().nullish(),
  tone: z.string().optional(),
  action: press.optional(),
  drag: z.object({ type: z.string(), coin: z.int() }).optional(),
  drop: z.object({ type: z.string() }).optional(),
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
  detail: z.string().nullish(),
  tone: z.string().optional(),
  disabled: z.boolean().optional(),
});

/** The picture table of the auction screen: the same facts as the boards, as data. */
const table = z.object({
  round: z.int(),
  limit: z.int(),
  card: z.array(shape),
  me: z
    .object({
      shape: shape.nullable(),
      bid: z.int().nullable(),
      dropped: z.boolean(),
      canTag: z.boolean(),
      bidding: z.boolean(),
      coins: z.array(z.object({ id: z.int(), value: z.int(), loaded: z.boolean() })),
      pieces: z.int(),
    })
    .nullable(),
  seats: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      shape: shape.nullable(),
      tagged: z.boolean(),
      sealed: z.boolean(),
      dropped: z.boolean(),
      left: z.boolean(),
      final: z
        .object({
          mask: z.int(),
          lines: z.int(),
          cells: z.int(),
          place: z.int(),
          stock: z.array(z.int()).length(3),
          coins: z.int(),
        })
        .nullable(),
    }),
  ),
  record: z.array(
    z.object({
      mine: z.object({ shape, bid: z.int() }).nullable(),
      lots: z.array(
        z.object({
          count: z.int(),
          names: z.array(z.string()),
          cost: z.int().nullable(),
          secret: z.boolean(),
        }),
      ),
    }),
  ),
});

export type Table = z.infer<typeof table>;

/** The table a seat sees: the public card, its own coins and bid (never the others'), the posted prices and the final standing. */
export const view = z.object({
  title: z.string(),
  phase: z.enum(['tag', 'auction', 'announce', 'finished']),
  dueAt: z.number(),
  boards: z.array(board),
  groups: z.array(z.object({ label: z.string(), controls: z.array(control) })),
  table,
  help: z.string(),
});
export type View = z.infer<typeof view>;
