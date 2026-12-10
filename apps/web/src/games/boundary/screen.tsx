import { lazy } from 'react';
import type { ScreenEntry } from '../screens.tsx';
import { aiLabel } from '../../screens/screen-logic.ts';
import { aiLabelsOf, seatOf, wallOf } from './wall-model.ts';

// Wall Go's screen comes down only with its own game.
const WallGame = lazy(() =>
  import('./WallGame.tsx').then((module) => ({ default: module.WallGame })),
);

export const boundaryScreen: ScreenEntry = ({ view, act, shell }) => {
  const wall = wallOf(view);
  if (!wall) return undefined;
  // Wall Go's moves name themselves by `action`; the message wants a `type` too, which the engine ignores.
  return (
    <WallGame
      wall={wall}
      selfId={seatOf(view, wall)}
      aiLabels={aiLabelsOf(view, wall, aiLabel)}
      onPlay={(turn, action) => act(turn, { type: action.action, ...action })}
    >
      {shell}
    </WallGame>
  );
};
