import { z } from 'zod';
import { boardSchema, controlGroupSchema } from '../match-view.ts';

// Loop Fence (packages/engine/src/games/loop-fence.ts): the moves a seat sends and the board view it gets.
// The keys are the legacy ones (games/matches/workbench-fence.mjs), so a saved screen of the old site reads the same.
// Values are not narrowed here: the engine refuses a wrong point or tool with the legacy reason.

/** One move: draw or clear a line between two points, pick the pen or the × marker, or press the buzzer. */
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('edge'), from: z.unknown(), to: z.unknown() }),
  z.object({ type: z.literal('tool'), tool: z.unknown() }),
  z.object({ type: z.literal('buzz') }),
]);
export type Action = z.infer<typeof action>;

const phase = z.enum(['draw', 'finished']);

/** The seat's own fence board (clues, its lines and × marks), the tool buttons, and the finish order. */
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
