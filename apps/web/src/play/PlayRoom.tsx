import type { RoomView } from '@archive/contracts';
import { useEffect, useMemo } from 'react';
import type { Session } from '../net/session.ts';
import { useApp } from '../store.ts';
import type { AppStore } from '../store.ts';
import { PlayShell } from './PlayShell.tsx';
import { clockModel, standings, statusModel } from './play-model.ts';
import { PlayWarnings } from './warnings-context.ts';
import { createWarningStore } from './warnings.ts';

/**
 * A running game or its result inside the play shell. The table is a placeholder until the game screens of
 * T166 onward fill it; the shell, the status strip, the clock and the warning are final.
 */
export function PlayRoom({
  store,
  session,
  view,
}: {
  store: AppStore;
  session: Session;
  view: RoomView;
}) {
  const warnings = useMemo(() => createWarningStore(), []);
  const connection = useApp(store, (state) => state.connection.status);
  const notice = useApp(store, (state) => state.notice);

  // A refused action reaches its author as the private warning, not as the page notice (PLAY-8).
  useEffect(() => {
    if (!notice) return;
    warnings.getState().show(notice);
    store.getState().setNotice(null);
  }, [notice, store, warnings]);
  useEffect(() => {
    if (connection === 'open') warnings.getState().reconnected();
  }, [connection, warnings]);
  // Leaving the match clears the warning.
  useEffect(
    () => () => {
      warnings.getState().clear();
    },
    [warnings],
  );

  const status = statusModel(view);
  return (
    <PlayWarnings.Provider value={warnings}>
      <PlayShell
        status={status}
        clock={clockModel(view)}
        epoch={view}
        standings={standings(view)}
        warnings={warnings}
        connectionLost={connection !== 'open'}
        onLeave={() => {
          warnings.getState().clear();
          session.leave();
        }}
        table={
          status.finished ? undefined : (
            <p className="empty-list" role="status">
              게임 화면은 이어지는 작업에서 옮겨 와요.
            </p>
          )
        }
      />
    </PlayWarnings.Provider>
  );
}
