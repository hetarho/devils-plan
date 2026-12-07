import type { Session } from './net/session.ts';
import { Entry, RoomScreen, Rooms, TopBar } from './screens/index.ts';
import { useApp } from './store.ts';
import type { AppStore } from './store.ts';

// The shell: the store picks the screen. The entry, room list, lobby and game picker are in screens/;
// a running game is a stub until the game screens are ported.

export function App({ store, session }: { store: AppStore; session: Session }) {
  const screen = useApp(store, (state) => state.screen);
  const status = useApp(store, (state) => state.connection.status);
  const notice = useApp(store, (state) => state.notice);
  const name = useApp(store, (state) => state.name);
  return (
    <>
      <TopBar
        name={name}
        onPlayerMenu={
          screen === 'rooms'
            ? () => {
                store.getState().setNotice(null);
                store.getState().go('entry');
              }
            : null
        }
      />
      <main className="shell" data-screen={screen} data-connection={status}>
        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
        {screen === 'entry' && <Entry store={store} session={session} />}
        {screen === 'rooms' && <Rooms store={store} session={session} />}
        {screen === 'room' && <RoomScreen store={store} session={session} />}
      </main>
    </>
  );
}
