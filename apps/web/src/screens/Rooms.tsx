import type { RoomMode, RoomSummary } from '@archive/contracts';
import { STARTING_PIECES } from '@archive/engine/display';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { NET_CONFIG } from '../net/config.ts';
import { RoomRequestError } from '../net/rooms-api.ts';
import type { Session } from '../net/session.ts';
import { ThemeImage } from '../themes/ThemeImage.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { useApp } from '../store.ts';
import type { AppStore } from '../store.ts';
import {
  MODES,
  MODE_BY_ID,
  PRACTICE_TITLE,
  defaultRoomTitle,
  inviteFromSearch,
  closeRoomPrompt,
  inviteState,
  refreshedRoomList,
  roomRowClose,
  roomRowState,
} from './screen-logic.ts';
import type { ModeCard, RoomList } from './screen-logic.ts';
import { Sprite } from './Sprite.tsx';
import { useScreenEntry } from './useScreenEntry.ts';
import './rooms-empty.css';

const TITLE_MAX = 32;
const NOT_CONNECTED = '서버에 연결할 수 없어요. 다시 시도해 주세요.';

/** Refreshes the room list over HTTP every `roomListPollMs` while the screen is mounted. */
function useRoomList(session: Session, stamp: number, onError: (message: string | null) => void) {
  const [list, setList] = useState<RoomList>('loading');
  const reportError = useEffectEvent(onError);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const next = await session.rooms();
        if (stopped) return;
        setList((current) => refreshedRoomList(current, next));
        reportError(null);
      } catch (error) {
        if (stopped) return;
        setList((current) => refreshedRoomList(current, null));
        if (error instanceof RoomRequestError) reportError(error.message);
      }
      timer = setTimeout(() => void poll(), NET_CONFIG.roomListPollMs);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [session, stamp]);
  return list;
}

/** The mode cards, the invited room and the open rooms; a casual or tournament card opens the room form. */
export function Rooms({ store, session }: { store: AppStore; session: Session }) {
  const name = useApp(store, (state) => state.name);
  const [mode, setMode] = useState<RoomMode | null>(null);
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState(() => inviteFromSearch(window.location.search));
  const listError = useRef<string | null>(null);
  useScreenEntry(mode === null ? 'rooms-heading' : 'settings-heading');

  const setNotice = (message: string | null) => {
    store.getState().setNotice(message);
  };
  const admin = useApp(store, (state) => state.admin);
  const stamp = useApp(store, (state) => state.roomsStamp);
  const [closing, setClosing] = useState<RoomSummary | null>(null);
  const list = useRoomList(session, stamp, (message) => {
    // Refreshes can fill a cleared notice or replace their own error. Leave other notices alone.
    const { notice } = store.getState();
    if (notice !== null && notice !== listError.current) {
      listError.current = null;
      return;
    }
    if (notice !== message) setNotice(message);
    listError.current = message;
  });

  const attempt = async (operation: () => Promise<void> | boolean) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await operation();
      if (result === false) setNotice(NOT_CONNECTED);
    } catch (error) {
      setNotice(error instanceof RoomRequestError ? error.message : '요청을 처리할 수 없어요.');
    } finally {
      setBusy(false);
    }
  };

  const join = (code: string) =>
    attempt(() => {
      const sent = session.join(code, name);
      if (sent && invite === code) {
        const url = new URL(window.location.href);
        url.searchParams.delete('room');
        window.history.replaceState(null, '', url);
        setInvite(null);
      }
      return sent;
    });

  const create = (kind: RoomMode, title: string) =>
    attempt(() =>
      session.create({
        name,
        title,
        mode: kind,
        botDifficulty: 'normal',
        startingPieces: STARTING_PIECES,
      }),
    );

  if (mode !== null) {
    const card = MODE_BY_ID.get(mode);
    if (card)
      return (
        <RoomForm
          card={card}
          name={name}
          busy={busy}
          onBack={() => {
            setNotice(null);
            setMode(null);
          }}
          onCreate={(title) => void create(card.id, title)}
        />
      );
  }

  const items = Array.isArray(list) ? list : [];
  const invited = invite === null ? null : inviteState(items, invite);
  return (
    <section className="screen" aria-labelledby="rooms-heading">
      <header className="screen-heading">
        <div>
          <h1 id="rooms-heading" tabIndex={-1}>
            어떻게 즐길까요?
          </h1>
          <p className="subtle intro">
            모드를 골라 방을 만들거나, 아래 목록에서 친구가 만든 방에 입장하세요.
          </p>
        </div>
      </header>
      <div className="mode-grid">
        {MODES.map((card) => (
          <button
            key={card.id}
            type="button"
            className="frame mode-card"
            data-mode={card.id}
            disabled={busy}
            onClick={() => {
              setNotice(null);
              if (card.id === 'practice') void create('practice', PRACTICE_TITLE);
              else setMode(card.id);
            }}
          >
            <Sprite frame={card.icon} />
            <strong>
              <span className="display-text">{card.name}</span>
            </strong>
            <small>{card.text}</small>
            <em>{card.seats}</em>
          </button>
        ))}
      </div>
      <h2 className="rooms-subheading">열린 방</h2>
      {invite !== null && invited && (
        <div id="invite" className="frame panel invite">
          <p>
            초대받은 방 <strong id="invite-code">{invited.title}</strong>
          </p>
          <button
            type="button"
            className="frame secondary"
            id="join-invite"
            disabled={busy || invited.disabled}
            onClick={() => void join(invite)}
          >
            초대받은 방 입장
          </button>
        </div>
      )}
      <div className={admin ? 'frame panel room-table admin' : 'frame panel room-table'}>
        <div className="table-heading">
          <span>방 이름</span>
          <span>인원</span>
          <span>상태</span>
          <span />
        </div>
        <div id="room-list">
          {items.length === 0 ? (
            <p className="empty-list" role="status">
              {list === 'loading' ? (
                '방 목록을 불러오고 있어요.'
              ) : list === 'retrying' ? (
                '방 목록을 다시 불러오고 있어요.'
              ) : (
                <>
                  <ThemeImage
                    className="rooms-empty-picture"
                    src="/assets/design/rooms-empty.webp"
                    alt=""
                    width={384}
                    height={384}
                  />
                  아직 열린 방이 없어요.
                </>
              )}
            </p>
          ) : (
            items.map((item) => (
              <RoomRow
                key={item.code}
                item={item}
                busy={busy}
                admin={admin}
                onJoin={join}
                onClose={setClosing}
              />
            ))
          )}
        </div>
      </div>
      <Sheet
        open={closing !== null}
        onOpenChange={(open) => {
          if (!open) setClosing(null);
        }}
        title="방 강제 종료"
      >
        {closing && (
          <div className="close-room">
            <p>{closeRoomPrompt(closing)}</p>
            <div className="close-actions">
              <button
                type="button"
                className="frame primary"
                data-confirm-close={closing.code}
                onClick={() => {
                  if (!session.closeRoom(closing.code)) setNotice(NOT_CONNECTED);
                  setClosing(null);
                }}
              >
                강제 종료
              </button>
              <button
                type="button"
                className="frame secondary"
                onClick={() => {
                  setClosing(null);
                }}
              >
                취소
              </button>
            </div>
          </div>
        )}
      </Sheet>
    </section>
  );
}

function RoomRow({
  item,
  busy,
  admin,
  onJoin,
  onClose,
}: {
  item: RoomSummary;
  busy: boolean;
  admin: boolean;
  onJoin: (code: string) => unknown;
  onClose: (item: RoomSummary) => void;
}) {
  const { open, state } = roomRowState(item);
  const codeId = `room-code-${item.code}`;
  const mode = item.mode ? MODE_BY_ID.get(item.mode) : undefined;
  return (
    <div className={admin ? 'room-row admin' : 'room-row'}>
      <span className="room-title">
        {item.title}
        {mode && <span className="room-mode">{mode.name}</span>}
        <span id={codeId} className="row-code">
          {item.code}
        </span>
      </span>
      <span className="occupancy">{`${String(item.players)} / ${String(item.capacity)}명`}</span>
      <span className={open ? 'room-status open' : 'room-status'}>{state}</span>
      <button
        type="button"
        className="frame secondary"
        data-join={item.code}
        disabled={!open || busy}
        aria-label={`${item.title} 입장`}
        aria-describedby={codeId}
        onClick={() => void onJoin(item.code)}
      >
        입장
      </button>
      {roomRowClose(admin) && (
        <button
          type="button"
          className="frame secondary close-room-button"
          data-close={item.code}
          aria-label={`${item.title} 강제 종료`}
          aria-describedby={codeId}
          onClick={() => {
            onClose(item);
          }}
        >
          <span className="close-full">강제 종료</span>
          <span className="close-short" aria-hidden="true">
            종료
          </span>
        </button>
      )}
    </div>
  );
}

/** The room form of a casual or tournament room: its name. */
function RoomForm({
  card,
  name,
  busy,
  onBack,
  onCreate,
}: {
  card: ModeCard;
  name: string;
  busy: boolean;
  onBack: () => void;
  onCreate: (title: string) => void;
}) {
  const [title, setTitle] = useState(defaultRoomTitle(card.id, name));
  return (
    <section id="settings" className="screen catalogue-screen" aria-labelledby="settings-heading">
      <button type="button" className="muted-button" data-back onClick={onBack}>
        ← 방 목록
      </button>
      <header className="screen-heading">
        <h1 id="settings-heading" tabIndex={-1}>{`${card.name} 방 만들기`}</h1>
      </header>
      <form
        className="frame panel form-panel form"
        onSubmit={(event) => {
          event.preventDefault();
          onCreate(title);
        }}
      >
        <div id="settings-mode-note" className="mode-note">
          <Sprite frame={card.icon} />
          <span>{card.text}</span>
        </div>
        <label htmlFor="room-name">방 이름</label>
        <input
          id="room-name"
          name="title"
          placeholder="방 이름 입력"
          maxLength={TITLE_MAX}
          required
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
        />
        <button className="frame primary" type="submit" disabled={busy}>
          방 만들기
        </button>
      </form>
    </section>
  );
}
