import { lazy } from 'react';
import type { ScreenEntry } from '../screens.tsx';
import { gardenOf } from './garden-model.ts';

// Garden's screen: the stage Either Or hands over after selection five.
const GardenGame = lazy(() =>
  import('./GardenGame.tsx').then((module) => ({ default: module.GardenGame })),
);

export const gardenScreen: ScreenEntry = ({ view, act, shell }) => {
  const garden = gardenOf(view);
  if (!garden) return undefined;
  // Garden's moves ride inside Either Or's: the room turn keys the match, the park turn keys the move.
  return (
    <GardenGame
      garden={garden.park}
      selfId={garden.selfId}
      onPlay={(gardenTurn, move) => act(garden.turn, { type: 'garden', gardenTurn, move })}
    >
      {shell}
    </GardenGame>
  );
};
