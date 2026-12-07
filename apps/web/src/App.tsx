import { useState } from 'react';
import type { Session } from './net/session.ts';
import { useApp } from './store.ts';
import type { AppStore } from './store.ts';

// The shell's placeholder screens: the store picks the screen and each one is a stub until the
// entry, room list and lobby screens are ported (T164).

export function App({ store, session }: { store: AppStore; session: Session }) {
  const screen = useApp(store, (state) => state.screen);
  const status = useApp(store, (state) => state.connection.status);
  const notice = useApp(store, (state) => state.notice);
  return (
    <main data-screen={screen} data-connection={status}>
      {notice && <p role="status">{notice}</p>}
      {screen === 'entry' && <Entry store={store} session={session} />}
      {screen === 'rooms' && <Rooms store={store} session={session} />}
      {screen === 'room' && <Room store={store} session={session} />}
    </main>
  );
}

function Entry({ store, session }: { store: AppStore; session: Session }) {
  const saved = useApp(store, (state) => state.name);
  const entryRoom = useApp(store, (state) => state.entryRoom);
  const [name, setName] = useState(saved);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) return;
        if (entryRoom) {
          session.join(entryRoom, name);
          return;
        }
        store.getState().setName(name.trim());
        store.getState().go('rooms');
      }}
    >
      <label>
        아이디
        <input
          name="player-id"
          value={name}
          maxLength={16}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </label>
      <button type="submit">{entryRoom ? `${entryRoom} 방에 새로 입장` : '다음'}</button>
    </form>
  );
}

function Rooms({ store, session }: { store: AppStore; session: Session }) {
  const name = useApp(store, (state) => state.name);
  const [room, setRoom] = useState('');
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        session.join(room, name);
      }}
    >
      <label>
        방 번호
        <input
          name="room-code"
          inputMode="numeric"
          value={room}
          onChange={(event) => {
            setRoom(event.target.value);
          }}
        />
      </label>
      <button type="submit">입장</button>
    </form>
  );
}

function Room({ store, session }: { store: AppStore; session: Session }) {
  const view = useApp(store, (state) => state.view);
  if (!view) return null;
  return (
    <section>
      <h1>{view.code}</h1>
      <ul>
        {view.players.map((player) => (
          <li key={player.id}>{player.name}</li>
        ))}
      </ul>
      <button type="button" onClick={() => session.leave()}>
        나가기
      </button>
    </section>
  );
}
