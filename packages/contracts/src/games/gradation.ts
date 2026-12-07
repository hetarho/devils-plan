import { z } from 'zod';
import { boardSchema, controlGroupSchema } from '../match-view.ts';

// Gradation (packages/engine/src/games/gradation.ts): the moves a seat sends and the table view it gets.
// The keys are the legacy ones (games/matches/private-duels.mjs), so a saved screen of the old site reads the same.
// Values are not narrowed here: the engine refuses a wrong cube or cup with the legacy reason.

/** One move: put a cube in the cups, take one out, close the screen, or show a cup in the duel. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('add'), value: z.unknown(), place: z.unknown().optional() }),
  z.object({ type: z.literal('remove'), index: z.unknown().optional() }),
  z.object({ type: z.literal('lock') }),
  z.object({ type: z.literal('cup'), index: z.unknown() }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['set-cups', 'play-cup', 'reveal-cups', 'finished']);

/** The table a seat sees: the seats and duel, the colours left, its own cups, the stand and the past rounds. */
export const view = z.object({
  title: z.string(),
  phase,
  dueAt: z.number().optional(),
  help: z.string(),
  boards: z.array(boardSchema),
  groups: z.array(controlGroupSchema),
});
export type View = z.infer<typeof view>;
