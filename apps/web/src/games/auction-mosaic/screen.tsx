import { lazy } from 'react';
import type { ScreenEntry } from '../screens.tsx';
import { auctionOf, seatOf } from './auction-model.ts';

// Auction Bingo's screen too.
const AuctionGame = lazy(() =>
  import('./AuctionGame.tsx').then((module) => ({ default: module.AuctionGame })),
);

export const auctionMosaicScreen: ScreenEntry = ({ view, act, shell }) => {
  const auction = auctionOf(view);
  if (!auction) return undefined;
  // Auction Bingo sends its moves as the match does: a `type` the engine reads.
  return (
    <AuctionGame auction={auction} selfId={seatOf(view, auction)} onPlay={act}>
      {shell}
    </AuctionGame>
  );
};
