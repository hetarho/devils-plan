import { GAMES } from '@archive/engine/display';

// Which screen draws each catalogue game. Every game the server drives with boards, cells and controls uses the
// generic match renderer; the games with a screen of their own get a stub here until their screen task replaces
// it inside its own folder.

/** The games, plus Either Or's Garden stage, that draw their own screen instead of the generic renderer. */
export const CUSTOM_SCREENS = Object.freeze([
  'cube-count',
  'flag-memory',
  'shelf',
  'circuit',
  'boundary',
  'hold-bid',
  'link-auction',
  'gem-exchange',
  'auction-mosaic',
  'symmetric',
  'spot-diff',
  'garden',
  'gradation',
] as const);
export type CustomScreen = (typeof CUSTOM_SCREENS)[number];

export type Screen = { kind: 'match' } | { kind: 'custom'; id: CustomScreen };

const custom = new Set<string>(CUSTOM_SCREENS);
const isCustom = (id: string): id is CustomScreen => custom.has(id);

/** The screen for a game; Either Or hands its Garden stage to the Garden screen. */
export function screenFor(gameId: string, stage?: object): Screen {
  if (stage && 'garden' in stage && stage.garden) return { kind: 'custom', id: 'garden' };
  return isCustom(gameId) ? { kind: 'custom', id: gameId } : { kind: 'match' };
}

/** Every catalogue id with its screen. */
export const SCREENS: ReadonlyMap<string, Screen> = new Map(
  GAMES.map((game) => [game.id, screenFor(game.id)]),
);
