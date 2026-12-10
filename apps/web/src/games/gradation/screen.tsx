import { lazy } from 'react';
import type { ScreenEntry } from '../screens.tsx';
import { gradationOf, seatOf } from './gradation-model.ts';

// Gradation's screen too.
const GradationGame = lazy(() =>
  import('./GradationGame.tsx').then((module) => ({ default: module.GradationGame })),
);

export const gradationScreen: ScreenEntry = ({ view, act, shell }) => {
  const game = gradationOf(view);
  if (!game) return undefined;
  // Gradation sends its moves as the match does: a `type` the engine reads.
  return (
    <GradationGame game={game} selfId={seatOf(view, game)} onPlay={act}>
      {shell}
    </GradationGame>
  );
};
