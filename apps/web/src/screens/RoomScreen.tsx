import { useEffect, useState } from 'react';
import type { Session } from '../net/session.ts';
import { PlayRoom } from '../play/index.ts';
import { Tournament } from '../results/index.ts';
import { useApp } from '../store.ts';
import type { AppStore } from '../store.ts';
import { Lobby } from './Lobby.tsx';
import { Picker } from './Picker.tsx';
import { isHost } from './screen-logic.ts';

/**
 * The room as its lobby and game picker. Practice goes straight to the picker; in the other modes the host
 * opens it from the lobby. Any other stage is a game, drawn in the play shell (T165).
 */
export function RoomScreen({ store, session }: { store: AppStore; session: Session }) {
  const view = useApp(store, (state) => state.view);
  const admin = useApp(store, (state) => state.admin);
  const [picking, setPicking] = useState(false);
  const stage = view?.stage;
  useEffect(() => {
    // After a game the same members come back to the lobby, not to the picker.
    if (stage !== 'lobby') setPicking(false);
  }, [stage]);
  if (!view) {
    // Only a reload that resumes a seat shows the room screen without a view (PLAY-13).
    return (
      <p className="notice" data-tone="wait" role="status">
        방에 다시 연결하는 중…
      </p>
    );
  }
  const setNotice = (message: string | null) => {
    store.getState().setNotice(message);
  };

  if (view.stage === 'lobby') {
    const practice = view.mode === 'practice';
    if (practice || (picking && isHost(view))) {
      return (
        <Picker
          view={view}
          admin={admin}
          session={session}
          onNotice={setNotice}
          onBack={() => {
            setNotice(null);
            if (practice) session.leave();
            else setPicking(false);
          }}
        />
      );
    }
    return (
      <Lobby
        view={view}
        admin={admin}
        session={session}
        onNotice={setNotice}
        onPick={() => {
          setNotice(null);
          setPicking(true);
        }}
      />
    );
  }
  if (view.stage === 'interlude') {
    return (
      <Tournament
        view={view}
        session={session}
        onNotice={setNotice}
        onLeave={() => session.leave()}
      />
    );
  }
  return <PlayRoom store={store} session={session} view={view} />;
}
