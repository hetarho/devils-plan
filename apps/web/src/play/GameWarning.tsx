import { useStore } from 'zustand';
import { repeatCue, shownWarning } from './warnings.ts';
import type { WarningStore } from './warnings.ts';
import './styles/warning.css';

/**
 * The private warning of a refused action (PLAY-8). It is fixed to the corner of the viewport, so it stays in
 * view while the player scrolls, and it holds focus nowhere: dismissing hands focus back to `returnFocus`.
 */
export function GameWarning({
  store,
  connectionLost,
  returnFocus,
}: {
  store: WarningStore;
  connectionLost: boolean;
  returnFocus: () => HTMLElement | null;
}) {
  const state = useStore(store);
  const warning = shownWarning(state, connectionLost);
  const repeat = repeatCue(state);
  return (
    <aside
      id="game-warning"
      className="game-warning"
      hidden={!warning}
      data-connection={warning?.connection ? '' : undefined}
      data-refusals={state.message ? state.refusals : undefined}
      data-repeat={repeat}
      data-returned={repeat && state.returned ? '' : undefined}
    >
      <p id="game-warning-text" role="alert">
        {warning?.text ?? ''}
      </p>
      <button
        id="dismiss-game-warning"
        type="button"
        aria-label="게임 경고 닫기"
        onClick={() => {
          state.dismiss(connectionLost);
          returnFocus()?.focus({ preventScroll: true });
        }}
      >
        닫기
      </button>
    </aside>
  );
}
