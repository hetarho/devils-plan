import { createStore } from 'zustand/vanilla';
import type { StoreApi } from 'zustand/vanilla';

// The private warning of a game screen (PLAY-8): the reason a gameplay action was refused, shown only to its
// author, dismissible, and kept in view while the player scrolls. A lost connection is told apart from a
// refused move; an outdated turn is refreshed by the next view and never replayed.

export const CONNECTION_LOST_TEXT = '방과의 연결이 끊겨 다시 연결하는 중이에요.';

export interface WarningState {
  /** The refusal to show, or ''. */
  message: string;
  /**
   * The refusals in a row, the same text included. A retry clears the warning but not the row: the same
   * refusal coming back counts on. Dismissing it, or another refusal after a retry, starts over.
   */
  refusals: number;
  /** The last refusal of the row, kept through a retry. */
  refused: string;
  /** The last refusal found no other on show, so the warning comes back into view with it. */
  returned: boolean;
  /** The lost-connection notice was dismissed and stays away until the connection returns. */
  connectionDismissed: boolean;
}

export interface WarningActions {
  /** A refused action: its reason replaces any earlier warning. */
  show(message: string): void;
  /** The player retries, or leaves the match: the warning goes. */
  clear(): void;
  /** The player closes the warning; a dismissed lost-connection notice stays closed until it reconnects. */
  dismiss(connectionLost: boolean): void;
  /** The connection came back: a later loss warns again. */
  reconnected(): void;
}

export type WarningStore = StoreApi<WarningState & WarningActions>;

export function createWarningStore(): WarningStore {
  return createStore<WarningState & WarningActions>()((set) => ({
    message: '',
    refusals: 0,
    refused: '',
    returned: false,
    connectionDismissed: false,
    show: (message) => {
      set((state) => ({
        message,
        refused: message,
        returned: !state.message,
        refusals: state.message || state.refused === message ? state.refusals + 1 : 1,
      }));
    },
    clear: () => {
      set({ message: '', connectionDismissed: false });
    },
    dismiss: (connectionLost) => {
      set((state) => ({
        message: '',
        refusals: 0,
        refused: '',
        connectionDismissed: connectionLost || state.connectionDismissed,
      }));
    },
    reconnected: () => {
      set({ connectionDismissed: false });
    },
  }));
}

export interface ShownWarning {
  text: string;
  /** The notice is about the connection, not a refused move. */
  connection: boolean;
}

/** What the warning shows: a refusal first, else the lost connection unless it was dismissed. */
export function shownWarning(state: WarningState, connectionLost: boolean): ShownWarning | null {
  if (state.message) return { text: state.message, connection: false };
  if (connectionLost && !state.connectionDismissed) {
    return { text: CONNECTION_LOST_TEXT, connection: true };
  }
  return null;
}

/**
 * The cue of a shown refusal that follows another in the row, else undefined. It alternates with the count, so
 * each repeat changes the element and restarts the animation (styles/warning.css).
 */
export function repeatCue({ message, refusals }: WarningState): 'even' | 'odd' | undefined {
  if (!message || refusals < 2) return undefined;
  return refusals % 2 === 0 ? 'even' : 'odd';
}
