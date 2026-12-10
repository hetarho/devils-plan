import { lazy } from 'react';
import type { ScreenEntry } from '../screens.tsx';
import { holdBidOf } from './hold-bid-model.ts';

const HoldBidGame = lazy(() =>
  import('./HoldBidGame.tsx').then((module) => ({ default: module.HoldBidGame })),
);

export const holdBidScreen: ScreenEntry = ({ view, send, onPlay, shell }) => {
  const game = holdBidOf(view.match);
  if (!game) return undefined;
  return (
    <HoldBidGame
      key={`${view.code}/${String(view.matchId)}/${String(view.gameIndex)}`}
      game={game}
      serverTime={view.serverTime}
      onPlay={onPlay}
      send={send}
    >
      {shell}
    </HoldBidGame>
  );
};
