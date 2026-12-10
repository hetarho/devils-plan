import { lazy } from 'react';
import type { ScreenEntry } from '../screens.tsx';
import { symmetricOf } from './symmetric-model.ts';

// Symmetry Puzzle's screen too.
const SymmetricGame = lazy(() =>
  import('./SymmetricGame.tsx').then((module) => ({ default: module.SymmetricGame })),
);

export const symmetricScreen: ScreenEntry = ({ view, act, shell }) => {
  const symmetric = symmetricOf(view);
  if (!symmetric) return undefined;
  // Symmetry Puzzle sends its moves as the match does: a `type` the engine reads.
  return (
    <SymmetricGame symmetric={symmetric} onPlay={act}>
      {shell}
    </SymmetricGame>
  );
};
