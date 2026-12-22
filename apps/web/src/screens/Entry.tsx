import { playerNameSchema } from '@archive/contracts';
import { useState } from 'react';
import type { Session } from '../net/session.ts';
import { useApp } from '../store.ts';
import type { AppStore } from '../store.ts';
import { ThemeImage } from '../themes/ThemeImage.tsx';
import { useScreenEntry } from './useScreenEntry.ts';
import './entry.css';

const NAME_MAX = 16;
const INVALID_NAME = '아이디를 1~16자로 입력해 주세요.';

/** The entry: the player ID, or, after another tab took this device's seat, the ID to enter the room as a new player. */
export function Entry({ store, session }: { store: AppStore; session: Session }) {
  const saved = useApp(store, (state) => state.name);
  const entryRoom = useApp(store, (state) => state.entryRoom);
  const admin = useApp(store, (state) => state.admin);
  const notice = useApp(store, (state) => state.notice);
  const [name, setName] = useState(saved);
  const [password, setPassword] = useState('');
  useScreenEntry('identity-heading');
  return (
    <section className="screen compact" aria-labelledby="identity-heading">
      <div className="frame panel form-panel">
        <ThemeImage
          className="entry-mark"
          src="/assets/design/entry-mark.webp"
          alt=""
          width={512}
          height={512}
        />
        <h1 id="identity-heading" tabIndex={-1}>
          아이디 설정
        </h1>
        <p className="subtle intro">방에 입장할 때 표시할 아이디를 정해 주세요.</p>
        <form
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            const input = event.currentTarget.elements.namedItem('name') as HTMLInputElement;
            const parsed = playerNameSchema.safeParse(name);
            if (!parsed.success) {
              input.setCustomValidity(INVALID_NAME);
              input.reportValidity();
              return;
            }
            store.getState().setNotice(null);
            if (entryRoom) {
              if (!session.join(entryRoom, parsed.data)) {
                store.getState().setNotice('서버에 연결할 수 없어요. 다시 시도해 주세요.');
              }
              return;
            }
            session.rename(parsed.data);
            store.getState().go('rooms');
          }}
        >
          <label htmlFor="player-name">아이디</label>
          <div className="name-field">
            <input
              id="player-name"
              name="name"
              placeholder="아이디 입력"
              maxLength={NAME_MAX}
              autoComplete="nickname"
              required
              value={name}
              onChange={(event) => {
                event.target.setCustomValidity('');
                setName(event.target.value);
              }}
            />
            <span id="name-count" aria-hidden="true">
              {`${String(name.length)} / ${String(NAME_MAX)}`}
            </span>
          </div>
          <button className="frame primary" type="submit">
            {entryRoom ? `${entryRoom} 방에 새로 입장` : '방 목록으로'}
          </button>
        </form>
        <details className="admin-mode">
          <summary>관리자 모드</summary>
          {admin ? (
            <div className="form">
              <p>관리자 모드 켜짐</p>
              <button
                className="frame"
                type="button"
                onClick={() => {
                  session.adminLogout();
                }}
              >
                관리자 모드 끄기
              </button>
            </div>
          ) : (
            <form
              className="form"
              onSubmit={(event) => {
                event.preventDefault();
                if (password === '') return;
                store.getState().setNotice(null);
                if (!session.adminLogin(password)) {
                  store.getState().setNotice('서버에 연결할 수 없어요. 다시 시도해 주세요.');
                }
                setPassword('');
              }}
            >
              <label htmlFor="admin-password">관리자 비밀번호</label>
              <input
                id="admin-password"
                type="password"
                autoComplete="current-password"
                maxLength={128}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                }}
              />
              <button className="frame" type="submit">
                확인
              </button>
              {notice && <p role="status">{notice}</p>}
            </form>
          )}
        </details>
      </div>
    </section>
  );
}
