import { z } from 'zod';
import { matchViewSchema } from '../match-view.ts';

// Spot the Difference (packages/engine/src/games/spot-diff.ts): the moves a seat sends and the match view it gets.

/** A point on the picture in whole per mille of its side, 0 to 999. */
const permille = z.int().min(0).max(999);

/** Done memorising; put an X on the picture; take one X off by its place in the list; lock the marks. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('mark'), x: permille, y: permille }),
  z.object({ type: z.literal('unmark'), index: z.int().min(0) }),
  z.object({ type: z.literal('lock') }),
]);
export type Action = z.infer<typeof action>;

/** `[x, y, w, h]` of a changed place, in per mille of the picture. */
const box = z.tuple([z.number(), z.number(), z.number(), z.number()]);

export const spot = z.object({
  scene: z.string(),
  title: z.string(),
  /** The atlas of the scene's three states per region. */
  image: z.string(),
  /** The shown part of the picture, in whole regions. */
  window: z.object({
    col: z.int().min(0),
    row: z.int().min(0),
    cols: z.int().min(1),
    rows: z.int().min(1),
  }),
  /** One state, 0 to 2, for each of the 16 regions of the picture on screen; none during the blank. */
  states: z.array(z.int().min(0).max(2)).length(16).nullable(),
  /** The seat's own X marks. */
  marks: z.array(z.object({ x: permille, y: permille })),
  limit: z.int().min(1),
  /** How many places changed. */
  changes: z.int().min(1),
  /** The changed places and which of the seat's marks scored; only at the review. */
  places: z.array(box).optional(),
  hits: z.array(z.boolean()).optional(),
});
export type Spot = z.infer<typeof spot>;

export const view = matchViewSchema.extend({
  phase: z.enum(['observe', 'curtain', 'mark', 'review', 'finished']),
  spot,
  results: z.array(z.string()),
});
export type View = z.infer<typeof view>;
