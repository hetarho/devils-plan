import { lazy } from 'react';
import type { ScreenEntry } from '../screens.tsx';
import { gemOf, seatOf } from './gem-model.ts';

// Gem Black Market's screen too.
const GemGame = lazy(() => import('./GemGame.tsx').then((module) => ({ default: module.GemGame })));

export const gemExchangeScreen: ScreenEntry = ({ view, act, shell }) => {
  const gem = gemOf(view);
  if (!gem) return undefined;
  // Gem Black Market sends its moves as the match does: a `type` the engine reads.
  return (
    <GemGame gem={gem} selfId={seatOf(view, gem)} onPlay={act}>
      {shell}
    </GemGame>
  );
};
