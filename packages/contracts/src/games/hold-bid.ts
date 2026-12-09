import { z } from 'zod';
import { controlGroupSchema } from '../match-view.ts';

// 버티는 손 (packages/engine/src/games/hold-bid.ts): the moves a seat sends and the match view it gets.
// The view never holds a remaining budget before the final ranking, not even the viewer's own.

/** Press the button before the count, or let go of it. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hold') }),
  z.object({ type: z.literal('release') }),
]);
export type Action = z.infer<typeof action>;

const seat = z.looseObject({
  id: z.string(),
  name: z.string(),
  markers: z.int().nonnegative(),
  rank: z.int().optional(),
  /** Present only in the final ranking. */
  budgetMs: z.int().nonnegative().optional(),
});

/** The table every viewer sees; `me` holds the viewer's own button state and is absent for a spectator. */
export const view = z.object({
  layout: z.literal('hold-bid'),
  phase: z.enum(['auction', 'result', 'finished']),
  title: z.string(),
  dueAt: z.number().optional(),
  help: z.string(),
  groups: z.array(controlGroupSchema),
  results: z.array(z.string()),
  table: z.looseObject({
    auction: z.int(),
    auctions: z.int(),
    stage: z.enum(['gather', 'count', 'bid', 'result', 'finished']),
    openedAt: z.number().optional(),
    startedAt: z.number().optional(),
    countEndsAt: z.number().optional(),
    seats: z.array(seat),
    me: z.looseObject({ index: z.int(), holding: z.boolean() }).optional(),
    /** The finished auction's winner and how long it ran; never who bid. */
    last: z
      .object({ auction: z.int(), winner: z.string().nullable(), tenths: z.int().nonnegative() })
      .nullable(),
    ranked: z.array(z.string()),
  }),
});
export type View = z.infer<typeof view>;
