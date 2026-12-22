import { AI_BOTS } from '@archive/contracts';
import type { AiBot, RoomView } from '@archive/contracts';
import { BOT_LEVELS, PIECE_BONUS } from '@archive/engine/display';
import type { BotLevel } from '@archive/engine/display';
import { useRef, useState } from 'react';
import type { Session } from '../net/session.ts';
import {
  AI_GROUP_LABEL,
  MODE_BY_ID,
  inviteLink,
  isHost,
  lobbyTexts,
  pieceSummary,
  seatModels,
  seatName,
  startOpensPicker,
} from './screen-logic.ts';
import type { SeatModel } from './screen-logic.ts';
import { Sprite } from './Sprite.tsx';
import { useScreenEntry } from './useScreenEntry.ts';
import './lobby-emblem.css';

const NOT_CONNECTED = '연결이 끊겼어요. 연결이 돌아오면 다시 시도해 주세요.';

type Send = (sent: boolean) => void;

/** The lobby: seats with the host's bot controls, the room's bot level, the invite link and the start button (PLAY-3, GAMES-11). */
export function Lobby({
  view,
  session,
  onPick,
  onNotice,
  admin = false,
}: {
  admin?: boolean;
  view: RoomView;
  session: Session;
  onPick: () => void;
  onNotice: (message: string | null) => void;
}) {
  const host = isHost(view);
  const texts = lobbyTexts(view);
  const mode = MODE_BY_ID.get(view.mode);
  const self = view.players.find((player) => player.id === view.selfId);
  const pieces = pieceSummary(view, self, PIECE_BONUS);
  useScreenEntry('lobby-heading');
  const sent: Send = (ok) => {
    onNotice(ok ? null : NOT_CONNECTED);
  };

  return (
    <section className="screen settings-screen" aria-labelledby="lobby-heading">
      <button
        type="button"
        className="muted-button"
        data-leave
        onClick={() => {
          sent(session.leave());
        }}
      >
        ← 방 나가기
      </button>
      <header className="screen-heading">
        <div>
          <h1 id="lobby-heading" tabIndex={-1}>
            {view.settings.title}
          </h1>
          <p className="subtle intro">{texts.intro}</p>
        </div>
        {mode && <Sprite frame={mode.icon} className="lobby-emblem" />}
      </header>
      <div className="frame panel form-panel">
        <RoomInvite key={view.code} code={view.code} />
        <h2 id="players-heading">{texts.playersHeading}</h2>
        <ul id="lobby-players" className="players lobby-seats">
          {seatModels(view).map((seat) => (
            <Seat
              key={seat.slot}
              seat={seat}
              view={view}
              host={host}
              admin={admin}
              session={session}
              onSent={sent}
            />
          ))}
        </ul>
        {pieces && (
          <div id="lobby-pieces" className="frame piece-panel">
            <p data-piece-summary role="status">
              {pieces.text}
            </p>
            {pieces.showButton && view.pieceTarget !== null && (
              <button
                type="button"
                className="frame secondary"
                data-reserve-piece
                aria-pressed={pieces.reserved}
                onClick={() => {
                  if (view.pieceTarget === null) return;
                  sent(
                    session.send({
                      type: 'room.pieces',
                      gameIndex: view.pieceTarget,
                      use: !pieces.reserved,
                    }),
                  );
                }}
              >
                {pieces.button}
              </button>
            )}
          </div>
        )}
        {host && (
          <label id="bot-difficulty-field">
            봇 기본 난이도
            <select
              id="bot-difficulty"
              value={view.settings.botDifficulty ?? 'normal'}
              onChange={(event) => {
                sent(
                  session.send({
                    type: 'room.botLevel',
                    difficulty: event.target.value as BotLevel,
                  }),
                );
              }}
            >
              {BOT_LEVELS.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        {host && (
          <button
            type="button"
            className="frame primary full"
            id="start-game"
            onClick={() => {
              if (startOpensPicker(view)) onPick();
              else sent(session.send({ type: 'room.start' }));
            }}
          >
            {texts.start}
          </button>
        )}
        <p id="lobby-status" className="subtle intro" aria-live="polite">
          {texts.status}
        </p>
      </div>
    </section>
  );
}

type CopyFeedback = 'copied' | { url: string; attempt: number };

function RoomInvite({ code }: { code: string }) {
  // Only the latest attempt can show feedback. Each fallback remounts the input to select its URL.
  const latest = useRef(0);
  const [feedback, setFeedback] = useState<CopyFeedback | null>(null);

  const copy = async () => {
    const attempt = ++latest.current;
    setFeedback(null);
    const url = inviteLink(window.location.href, code);
    try {
      await navigator.clipboard.writeText(url);
      if (attempt === latest.current) setFeedback('copied');
    } catch {
      if (attempt === latest.current) setFeedback({ url, attempt });
    }
  };

  return (
    <>
      <div className="frame room-code">
        <div>
          <span className="subtle">방 코드</span>
          <strong id="lobby-code">{code}</strong>
        </div>
        <button
          type="button"
          className="frame secondary"
          id="copy-room"
          onClick={() => void copy()}
        >
          {feedback === 'copied' ? '링크 복사 완료' : '초대 링크'}
        </button>
      </div>
      {feedback && feedback !== 'copied' && (
        <input
          key={feedback.attempt}
          id="invite-link"
          type="url"
          aria-label="초대 링크"
          readOnly
          value={feedback.url}
          autoFocus
          onFocus={(event) => {
            event.currentTarget.select();
          }}
        />
      )}
    </>
  );
}

function Seat({
  seat,
  view,
  host,
  admin,
  session,
  onSent,
}: {
  seat: SeatModel;
  view: RoomView;
  host: boolean;
  admin: boolean;
  session: Session;
  onSent: Send;
}) {
  const { slot, player } = seat;
  const add = player === null;
  // The seat can change while Space or a pointer is held on this same button.
  const addOnPress = useRef<boolean | null>(null);
  const addOnRelease = useRef<boolean | null>(null);
  const release = () => {
    // A canceled press must not consume a later independent click.
    addOnRelease.current = addOnPress.current;
    addOnPress.current = null;
  };
  const toggle = (
    <button
      type="button"
      className="frame secondary seat-button"
      aria-label={`${String(slot)}번 자리 ${add ? '봇 추가' : '봇 빼기'}`}
      onPointerDown={(event) => {
        if (event.button === 0) addOnPress.current = add;
      }}
      onPointerUp={(event) => {
        if (event.button === 0) release();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.repeat) event.preventDefault();
        if (event.key === ' ' && !event.repeat) addOnPress.current = add;
      }}
      onKeyUp={(event) => {
        if (event.key !== ' ') return;
        // After tabbing away and back, only a still-active button clicks on Space release.
        if (event.currentTarget.matches(':active')) release();
        else addOnPress.current = null;
      }}
      onClick={() => {
        const intended = addOnRelease.current;
        addOnRelease.current = null;
        if (intended !== null && intended !== add) return;
        onSent(session.send({ type: 'room.seat', slot, occupied: add }));
      }}
    >
      {add ? '＋ 봇 추가' : '빼기'}
    </button>
  );
  return (
    <li className={player ? undefined : 'vacant'}>
      <span className="seat-number">{String(slot).padStart(2, '0')}</span>
      <span className="seat-name">{player ? seatName(player, view.selfId) : '빈자리'}</span>
      {seat.host && <span className="subtle">방장</span>}
      {player?.bot && !host && <span className="subtle">{seat.levelLabel}</span>}
      {host && (add || player.bot) && (
        <div className="seat-bot-actions">
          {player && (
            <select
              className="seat-difficulty"
              data-slot={slot}
              aria-label={`${String(slot)}번 자리 봇 난이도`}
              value={seat.ai ?? seat.level ?? ''}
              onChange={(event) => {
                onSent(
                  session.send({
                    type: 'room.botLevel',
                    slot,
                    difficulty:
                      event.target.value === '' ? null : (event.target.value as BotLevel | AiBot),
                  }),
                );
              }}
            >
              <option value="">{`기본 · ${botDefaultLabel(view)}`}</option>
              {BOT_LEVELS.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
              {admin ? (
                <optgroup label={AI_GROUP_LABEL}>
                  {AI_BOTS.map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </optgroup>
              ) : (
                seat.ai && (
                  <option value={seat.ai} disabled>
                    {seat.levelLabel}
                  </option>
                )
              )}
            </select>
          )}
          {toggle}
        </div>
      )}
    </li>
  );
}

const botDefaultLabel = (view: RoomView) =>
  BOT_LEVELS.find(({ id }) => id === (view.settings.botDifficulty ?? 'normal'))?.label ?? '';
