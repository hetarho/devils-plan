import { createContext, useContext } from 'react';
import type { WarningStore } from './warnings.ts';

/** The warning store of the game on screen; a game screen shows a refusal and clears it when the player retries. */
export const PlayWarnings = createContext<WarningStore | null>(null);

export function usePlayWarnings(): WarningStore {
  const store = useContext(PlayWarnings);
  if (!store) throw new Error('usePlayWarnings needs a PlayRoom');
  return store;
}
