import { z } from 'zod';
import { boardSchema, controlGroupSchema } from '../match-view.ts';

// The Vault (packages/engine/src/games/vault.ts): the moves a resident sends and the table view each seat gets.
// The keys are the legacy ones (games/matches/workbench-pieces.mjs), so a saved screen of the old site reads the same.
// Values are not narrowed here: the engine refuses a wrong part, piece or target with the legacy reason.

/** One move: look at or open a part of the room, work the key, challenge, reach, name a target or go back. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('inspect'), part: z.unknown() }),
  z.object({ type: z.literal('tear'), part: z.unknown() }),
  z.object({ type: z.literal('insert') }),
  z.object({ type: z.literal('turn') }),
  z.object({ type: z.literal('mirror') }),
  z.object({
    type: z.literal('place'),
    set: z.unknown(),
    piece: z.unknown(),
    anchor: z.unknown(),
    grabX: z.unknown().optional(),
    grabY: z.unknown().optional(),
  }),
  z.object({ type: z.literal('lift'), set: z.unknown(), piece: z.unknown() }),
  z.object({ type: z.literal('challenge') }),
  z.object({ type: z.literal('reach'), way: z.unknown() }),
  z.object({ type: z.literal('curse'), target: z.unknown() }),
  z.object({ type: z.literal('leave') }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['room', 'key', 'vault', 'reach', 'curse', 'finished']);

/** The room, key hole or vault of the seat's own stage; a seat outside the vault sees nothing of it. */
export const view = z.object({
  title: z.string(),
  phase,
  round: z.number(),
  dueAt: z.number().optional(),
  help: z.string(),
  boards: z.array(boardSchema),
  groups: z.array(controlGroupSchema),
});
export type View = z.infer<typeof view>;
