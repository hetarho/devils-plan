import type { RoomView } from '@archive/contracts';
import { lazy } from 'react';
import type { ReactElement, ReactNode } from 'react';
import type { OnPlay } from '../match/match-view.ts';
import type { Session } from '../net/session.ts';
import type { ObservationParts } from './observation/ObservationGame.tsx';
import type { CustomScreen } from './index.ts';
import { auctionMosaicScreen } from './auction-mosaic/screen.tsx';
import { boundaryScreen } from './boundary/screen.tsx';
import { circuitScreen } from './circuit/screen.tsx';
import { gardenScreen } from './garden/screen.tsx';
import { gemExchangeScreen } from './gem-exchange/screen.tsx';
import { gradationScreen } from './gradation/screen.tsx';
import { holdBidScreen } from './hold-bid/screen.tsx';
import { linkAuctionScreen } from './link-auction/screen.tsx';
import { observationScreen } from './observation/screen.tsx';
import { shelfScreen } from './shelf/screen.tsx';
import { spotOf } from './spot-diff/spot-model.ts';
import { symmetricScreen } from './symmetric/screen.tsx';

/** What a game's own screen hands the shell: its table, its records, and for a quiz the status panel's slots. */
export type ScreenParts = Partial<ObservationParts> & { table?: ReactNode; info?: ReactNode };

/** An action body as the message carries it: a `type` the server reads, then the game's own fields. */
export interface GameAction {
  type: string;
  [field: string]: unknown;
}

/**
 * What PlayRoom hands every entry. `act` and `onPlay` keep one identity while the room's game stays the same.
 * That holds only for what the entry passes on as it is: the Wall Go (boundary), Gomoku (link-auction), Shelf,
 * Circuit and Garden entries pass a per-render arrow to their game, and only its local `send` closures use it.
 */
export interface ScreenContext {
  view: RoomView;
  /** The room's status says the game is over (`status.finished`). */
  finished: boolean;
  send: Session['send'];
  /** Sends one `game.act` for this room's game and match; each entry shapes its own action body. */
  act: (turn: string, action: GameAction) => unknown;
  /** The generic match renderer's callback: the action as it is. */
  onPlay: OnPlay;
  shell: (parts?: ScreenParts) => ReactNode;
}

/** Draws one game from the room view, or returns `undefined` while the view holds no model for it. */
export type ScreenEntry = (context: ScreenContext) => ReactElement | undefined;

// Spot the Difference's screen too (its folder stays as T238/T319 left it).
const SpotGame = lazy(() =>
  import('./spot-diff/SpotGame.tsx').then((module) => ({ default: module.SpotGame })),
);

const spotDiffScreen: ScreenEntry = ({ view, act, shell }) => {
  const spot = spotOf(view);
  if (!spot) return undefined;
  // Spot the Difference sends its moves as the match does: a `type` the engine reads.
  return (
    <SpotGame spot={spot} onPlay={act}>
      {shell}
    </SpotGame>
  );
};

/** One entry per game that draws its own screen; a screen in CUSTOM_SCREENS without one fails typecheck. */
export const SCREEN_ENTRIES = {
  'cube-count': observationScreen,
  'flag-memory': observationScreen,
  shelf: shelfScreen,
  circuit: circuitScreen,
  boundary: boundaryScreen,
  'hold-bid': holdBidScreen,
  'link-auction': linkAuctionScreen,
  'gem-exchange': gemExchangeScreen,
  'auction-mosaic': auctionMosaicScreen,
  symmetric: symmetricScreen,
  'spot-diff': spotDiffScreen,
  garden: gardenScreen,
  gradation: gradationScreen,
} satisfies Record<CustomScreen, ScreenEntry>;
