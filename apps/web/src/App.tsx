import { Component } from 'react';
import type { ReactNode } from 'react';
import type { Session } from './net/session.ts';
import { Entry, RoomScreen, Rooms, TopBar } from './screens/index.ts';
import { useApp } from './store.ts';
import type { AppStore, Screen } from './store.ts';
import './styles/connection.css';

// The shell: the store picks the screen. The entry, room list, lobby and game picker are in screens/;
// a running game is a stub until the game screens are ported. A screen that fails to draw never leaves a
// blank page (ARCH-8): the room screen leaves its room for the room list, any other offers a reload.

interface GuardProps {
  screen: Screen;
  onFault: (screen: Screen, error: unknown) => void;
  children: ReactNode;
}

/** Catches a screen's drawing failure; the shell keys it by screen, so a new screen starts clean. */
class ScreenGuard extends Component<GuardProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    this.props.onFault(this.props.screen, error);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if (this.props.screen === 'room') return null;
    return (
      <div className="screen-fault" role="alert">
        <p>화면을 그리지 못했어요.</p>
        <button
          type="button"
          className="frame primary"
          onClick={() => {
            location.reload();
          }}
        >
          다시 불러오기
        </button>
      </div>
    );
  }
}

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
        <ScreenGuard
          key={screen}
          screen={screen}
          onFault={(failed, error) => {
            console.error('screen failed', failed, error);
            if (failed === 'room') session.abandon();
          }}
        >
          {screen === 'entry' && <Entry store={store} session={session} />}
          {screen === 'rooms' && <Rooms store={store} session={session} />}
          {screen === 'room' && <RoomScreen store={store} session={session} />}
        </ScreenGuard>
      </main>
    </>
  );
}
