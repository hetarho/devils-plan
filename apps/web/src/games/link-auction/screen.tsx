import { lazy } from 'react';
import type { ScreenEntry } from '../screens.tsx';
import { gomokuOf, seatOf } from './gomoku-model.ts';

// Point Gomoku's screen too.
const GomokuGame = lazy(() =>
  import('./GomokuGame.tsx').then((module) => ({ default: module.GomokuGame })),
);

export const linkAuctionScreen: ScreenEntry = ({ view, act, shell }) => {
  const gomoku = gomokuOf(view);
  if (!gomoku) return undefined;
  // Point Gomoku's moves name themselves by `action` as well.
  return (
    <GomokuGame
      gomoku={gomoku}
      selfId={seatOf(view, gomoku)}
      onPlay={(turn, action) => act(turn, { type: action.action, ...action })}
    >
      {shell}
    </GomokuGame>
  );
};
