import { lazy } from 'react';
import type { ScreenEntry } from '../screens.tsx';
import { heavyOf, seatOf } from './shelf-model.ts';

// Heavy 13's screen too.
const ShelfGame = lazy(() =>
  import('./ShelfGame.tsx').then((module) => ({ default: module.ShelfGame })),
);

export const shelfScreen: ScreenEntry = ({ view, act, shell }) => {
  const heavy = heavyOf(view);
  if (!heavy) return undefined;
  // Heavy 13 sends its moves as the match does: an `action` the engine reads, plus the `type` the message wants.
  return (
    <ShelfGame
      heavy={heavy}
      selfId={seatOf(view, heavy)}
      onPlay={(turn, action) => act(turn, { type: action.action, ...action })}
    >
      {shell}
    </ShelfGame>
  );
};
