import { z } from 'zod';

// Garden (packages/engine/src/games/garden.ts): the moves a seat sends and the park view it gets. Garden is a stage of
// Either Or, so it has no catalogue entry in GAME_VIEWS. The keys are the legacy ones (games/garden.mjs).

const coordinate = z.int().min(-5).max(12);

/** One move: a draft, a sealed choice, a pairing request, an installation, a placement or a share. */
export const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('choose'), tile: z.int().positive() }),
  z.object({ action: z.literal('decide'), value: z.string() }),
  z.object({ action: z.literal('propose'), target: z.string() }),
  z.object({ action: z.literal('install'), x: coordinate, y: coordinate }),
  z.object({ action: z.literal('skip-install') }),
  z.object({
    action: z.literal('place'),
    x: coordinate,
    y: coordinate,
    rotation: z.int().min(0).max(3),
    trim: z.array(z.int().nonnegative()).max(2).optional(),
  }),
  z.object({ action: z.literal('pass') }),
  z.object({ action: z.literal('share-offer'), points: z.int().nonnegative() }),
  z.object({ action: z.literal('share-accept') }),
  z.object({ action: z.literal('share-even') }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum([
  'choose',
  'stance',
  'alliance',
  'pairing',
  'equipment',
  'install',
  'place',
  'share',
  'finished',
]);

/** One seat as the table shows it; the sealed choices (`stance` to `proposal`) come only to their owner. */
const seat = z.object({
  id: z.string(),
  name: z.string(),
  bot: z.boolean(),
  botDifficulty: z.string().optional(),
  color: z.int().nonnegative(),
  tile: z.int().positive().nullable(),
  points: z.int(),
  status: z.enum(['placed', 'passed']).nullable(),
  priority: z.int().positive(),
  seriesScore: z.number(),
  left: z.boolean().optional(),
  partner: z.string().optional(),
  pairing: z.boolean().optional(),
  asksMe: z.boolean().optional(),
  stance: z.string().optional(),
  alliance: z.string().optional(),
  equipment: z.string().optional(),
  informed: z.boolean().optional(),
  proposal: z.string().optional(),
});

/** The park as one seat sees it: the draft, the installations and tiles placed so far, and whose move it is. */
export const view = z.object({
  phase,
  turn: z.int().positive(),
  order: z.array(z.string()),
  pending: z.array(z.string()),
  features: z.array(
    z.object({
      x: z.int(),
      y: z.int(),
      kind: z.enum(['plus', 'minus', 'tree']),
      id: z.string(),
    }),
  ),
  placements: z.array(
    z.object({
      id: z.string(),
      tile: z.int().positive(),
      rotation: z.int().min(0).max(3),
      x: z.int(),
      y: z.int(),
      trim: z.array(z.int().nonnegative()),
      color: z.int().nonnegative(),
    }),
  ),
  dueAt: z.number().nullable(),
  rivalLimit: z.int().positive(),
  activeId: z.string().nullable(),
  events: z.array(
    z.object({
      turn: z.int().positive(),
      phase,
      id: z.string(),
      action: z.string().optional(),
      tile: z.int().positive().nullable(),
      points: z.int(),
      timedOut: z.boolean(),
    }),
  ),
  seats: z.array(seat),
  rivalBonus: z.boolean().optional(),
  feature: z.enum(['plus', 'minus', 'tree']).optional(),
  featureName: z.string().optional(),
  share: z
    .object({
      points: z.int().positive(),
      offer: z.int().nonnegative().nullable(),
      recipient: z.string(),
      proposer: z.string(),
    })
    .optional(),
});
export type View = z.infer<typeof view>;
