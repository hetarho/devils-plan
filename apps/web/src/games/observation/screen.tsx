import { lazy } from 'react';
import type { ScreenEntry } from '../screens.tsx';

// The observation screen (Cube Count and Flags) comes down with those games only: it carries the cube scene (ARCH-10).
const ObservationGame = lazy(() =>
  import('./ObservationGame.tsx').then((module) => ({ default: module.ObservationGame })),
);

/** Cube Count and Flags share this screen; a finished game shows the shell's result instead. */
export const observationScreen: ScreenEntry = ({ view, send, shell }) =>
  view.stage === 'finished' ? undefined : (
    <ObservationGame view={view} send={send}>
      {shell}
    </ObservationGame>
  );
