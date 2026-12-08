export const ENGINE_PACKAGE = 'engine';

export * from './types.ts';
export * from './rng.ts';
export * from './toolkit.ts';
export * from './bots.ts';
export * from './registry.ts';
export * from './catalog.ts';
export * from './pieces.ts';
export * from './levels.ts';
export * from './tournament.ts';
// Hidden Word reads its association data from the caller (ARCH-7): the server registers it at boot.
export { setWordData, wordDataFrom, type WordData, type WordTable } from './games/word-compass.ts';
// Wall Go's AI seats: the server asks for the legal options and the built-in move (ADMIN-3, ARCH-14).
export {
  aiActor as wallGoAiActor,
  aiOptions as wallGoAiOptions,
  builtInActions as wallGoBuiltInActions,
  type AiOption as WallGoAiOption,
  type WallAction as WallGoAction,
} from './games/boundary.ts';
