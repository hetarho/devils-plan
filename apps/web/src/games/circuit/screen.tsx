import { lazy } from 'react';
import type { ScreenEntry } from '../screens.tsx';
import { circuitOf, seatOf } from './circuit-model.ts';

// Russian Roulette's screen too.
const CircuitGame = lazy(() =>
  import('./CircuitGame.tsx').then((module) => ({ default: module.CircuitGame })),
);

export const circuitScreen: ScreenEntry = ({ view, act, shell }) => {
  const circuit = circuitOf(view);
  if (!circuit) return undefined;
  // Russian Roulette's moves name a tool; the message wants a `type` too, which the engine ignores.
  return (
    <CircuitGame
      circuit={circuit}
      selfId={seatOf(view, circuit)}
      onPlay={(turn, action) => act(turn, { type: 'turn', ...action })}
    >
      {shell}
    </CircuitGame>
  );
};
