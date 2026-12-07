import { useEffect, useState } from 'react';
import type { Session } from '../net/session.ts';
import { useApp } from '../store.ts';
import type { AppStore } from '../store.ts';
import { Lobby } from './Lobby.tsx';
import { Picker } from './Picker.tsx';
import { isHost } from './screen-logic.ts';

/**
 * The room as its lobby and game picker. Practice goes straight to the picker; in the other modes the host
 * opens it from the lobby. Any other stage is a game, which later tasks port (T165 onward).
 */
export function RoomScreen({ store, session }: { store: AppStore; session: Session }) {
  const view = useApp(store, (state) => state.view);
  const [picking, setPicking] = useState(false);
  const stage = view?.stage;
  useEffect(() => {
    // After a game the same members come back to the lobby, not to the picker.
    if (stage !== 'lobby') setPicking(false);
  }, [stage]);
  if (!view) return null;
  const setNotice = (message: string | null) => {
    store.getState().setNotice(message);
  };

  if (view.stage === 'lobby') {
    const practice = view.mode === 'practice';
    if (practice || (picking && isHost(view))) {
      return (
        <Picker
          view={view}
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
        session={session}
        onNotice={setNotice}
        onPick={() => {
          setNotice(null);
          setPicking(true);
        }}
      />
    );
  }
  return (
    <section className="screen settings-screen" aria-labelledby="game-heading">
      <h1 id="game-heading">{view.settings.title}</h1>
      <p className="subtle intro">게임 화면은 이어지는 작업에서 옮겨 와요.</p>
      <button type="button" className="muted-button" data-leave onClick={() => session.leave()}>
        ← 방 나가기
      </button>
    </section>
  );
}
