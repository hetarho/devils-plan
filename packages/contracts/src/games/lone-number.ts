import { z } from 'zod';
import { controlGroupSchema } from '../match-view.ts';

// 외로운 숫자 (packages/engine/src/games/lone-number.ts): the moves a seat sends and the match view it gets.
// A move names cards 1 to 8; the engine refuses a bad one with its own reason.

/** Put two cards out face down, or keep one of the two put out. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('putOut'), left: z.unknown(), right: z.unknown() }),
  z.object({ type: z.literal('keep'), card: z.unknown() }),
]);
export type Action = z.infer<typeof action>;

const seat = z.looseObject({
  id: z.string(),
  name: z.string(),
  points: z.int().nonnegative(),
  markers: z.int().nonnegative(),
  used: z.array(z.int()),
  status: z.string(),
  /** The pair a seat put out, present once every seat has put out. */
  out: z.tuple([z.int(), z.int()]).nullable().optional(),
  /** The card a seat kept, present once every seat has kept. */
  kept: z.int().nullable().optional(),
});

/** The table every viewer sees; `me` holds the viewer's own hand, waiting card and choices, and is absent for a spectator. */
export const view = z.object({
  layout: z.literal('lone-number'),
  phase: z.enum(['out', 'keep', 'result', 'finished']),
  title: z.string(),
  dueAt: z.number().optional(),
  help: z.string(),
  groups: z.array(controlGroupSchema),
  results: z.array(z.string()),
  table: z.looseObject({
    round: z.int(),
    rounds: z.int(),
    survival: z.array(z.int()),
    nextSurvival: z.int().nullable(),
    seats: z.array(seat),
    me: z
      .looseObject({
        hand: z.array(z.int()),
        waiting: z.int().nullable(),
        out: z.tuple([z.int(), z.int()]).nullable(),
        kept: z.int().nullable(),
      })
      .optional(),
    last: z.unknown(),
    ranked: z.array(z.string()),
  }),
});
export type View = z.infer<typeof view>;
