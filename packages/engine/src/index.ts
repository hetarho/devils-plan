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
export {
  dealableAnswers,
  hasWordEdition,
  CURRENT_WORD_EDITION,
  LEGACY_WORD_EDITION,
  setWordData,
  wordDataFrom,
  type WordData,
  type WordTable,
} from './games/word-compass.ts';
// Wall Go's AI seats: the server asks for the legal options, the question with its shortlist and the built-in move (ADMIN-3, ADMIN-8, ARCH-14).
export {
  aiActor as wallGoAiActor,
  aiOptions as wallGoAiOptions,
  aiQuestion as wallGoAiQuestion,
  builtInActions as wallGoBuiltInActions,
  type AiOption as WallGoAiOption,
  type AiQuestion as WallGoAiQuestion,
  type WallAction as WallGoAction,
} from './games/boundary.ts';
// Spot the Difference's layered scenes: the web reads a scene's layout by id and the dealer turns it into a deal (GAMES-10).
export {
  dealSpotLayers,
  SPOT_DEAL,
  SPOT_LAYER_SCENES,
  spotLayerScene,
  type SpotLayerChange,
  type SpotLayerDeal,
  type SpotLayerRequest,
  type SpotLayerWindow,
} from './games/shared/spot-layer-deal.ts';
export {
  SPOT_LAYERS,
  spotLayerImagePath,
  spotLayerPairKind,
  spotLayerPairs,
  type SpotLayerBox,
  type SpotLayerFrame,
  type SpotLayerKind,
  type SpotLayerPair,
  type SpotLayerScene,
  type SpotLayerState,
  type SpotLayerThing,
} from './games/shared/spot-layers.ts';
