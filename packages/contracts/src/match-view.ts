import { z } from 'zod';

// The server-driven match view of the legacy server (games/matches/*.mjs): boards of cells, groups of
// controls, an optional text entry and result lines. A game draws its own screen from these parts, so
// unknown keys are kept for the renderer; a game's own payload is checked in games/<id>.ts.

/** A move a seat sends back unchanged with `game.act`; the game reads the rest of its fields. */
export const gameActionSchema = z.looseObject({ type: z.string().min(1) });
export type GameAction = z.infer<typeof gameActionSchema>;

/** Drag and drop handles: the action is sent when the drag ends on a matching drop target. */
const dragSchema = z.looseObject({});

export const cellSchema = z.looseObject({
  text: z.union([z.string(), z.number(), z.null()]).optional(),
  detail: z.string().nullable().optional(),
  caption: z.string().optional(),
  tone: z.string().optional(),
  role: z.string().optional(),
  appearance: z.string().optional(),
  ariaLabel: z.string().optional(),
  symbol: z.string().optional(),
  image: z.string().optional(),
  sprite: z.number().optional(),
  imageTurn: z.number().optional(),
  action: gameActionSchema.optional(),
  drag: dragSchema.optional(),
  drop: dragSchema.optional(),
});
export type Cell = z.infer<typeof cellSchema>;

export const boardSchema = z.looseObject({
  label: z.string(),
  columns: z.int().positive(),
  cells: z.array(cellSchema),
  style: z.string().optional(),
  role: z.string().optional(),
  scene: z.string().optional(),
  keep: z.boolean().optional(),
  compact: z.boolean().optional(),
});
export type Board = z.infer<typeof boardSchema>;

export const controlSchema = z.looseObject({
  label: z.string().optional(),
  text: z.string().optional(),
  detail: z.string().nullable().optional(),
  tone: z.string().optional(),
  appearance: z.string().optional(),
  ariaLabel: z.string().optional(),
  badge: z.number().optional(),
  disabled: z.boolean().optional(),
  action: gameActionSchema.optional(),
  drag: dragSchema.optional(),
  drop: dragSchema.optional(),
});
export type Control = z.infer<typeof controlSchema>;

export const controlGroupSchema = z.looseObject({
  /** A group may go without a heading, as Hidden Word's second-answer controls do; the screen draws none then. */
  label: z.string().optional(),
  controls: z.array(controlSchema),
  style: z.string().optional(),
  columns: z.int().positive().optional(),
});
export type ControlGroup = z.infer<typeof controlGroupSchema>;

/** A typed answer such as a number or a word, submitted as `action` with the entry's field added. */
export const entrySchema = z.looseObject({
  type: z.string(),
  label: z.string(),
  action: gameActionSchema,
  field: z.string().optional(),
  fields: z
    .array(
      z.object({ field: z.string(), label: z.string(), maxLength: z.int().positive().optional() }),
    )
    .nonempty()
    .optional(),
  submitLabel: z.string().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  maxLength: z.int().positive().optional(),
});
export type Entry = z.infer<typeof entrySchema>;

export const matchViewSchema = z.looseObject({
  title: z.string(),
  phase: z.string(),
  /** The match turn key; a `game.act` for another turn is stale (PLAY-8). */
  turn: z.string(),
  round: z.number(),
  dueAt: z.number().optional(),
  layout: z.string().optional(),
  help: z.union([z.string(), z.array(z.string())]).optional(),
  rules: z.string().optional(),
  boards: z.array(boardSchema).optional(),
  groups: z.array(controlGroupSchema).optional(),
  entry: entrySchema.optional(),
  results: z.array(z.string()).optional(),
  // Game payloads drawn by a dedicated renderer; games/<id>.ts types them.
  table: z.unknown().optional(),
  bench: z.unknown().optional(),
  outcome: z.unknown().optional(),
});
export type MatchView = z.infer<typeof matchViewSchema>;
