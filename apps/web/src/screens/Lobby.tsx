import { AI_BOTS } from '@archive/contracts';
import type { AiBot, RoomView } from '@archive/contracts';
import { BOT_LEVELS, PIECE_BONUS } from '@archive/engine/display';
import type { BotLevel } from '@archive/engine/display';
import { useState } from 'react';
import type { Session } from '../net/session.ts';
import {
  AI_GROUP_LABEL,
  inviteLink,
  isHost,
  lobbyTexts,
  pieceSummary,
  seatModels,
  seatName,
  startOpensPicker,
} from './screen-logic.ts';
import type { SeatModel } from './screen-logic.ts';
import { useScreenEntry } from './useScreenEntry.ts';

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
  const self = view.players.find((player) => player.id === view.selfId);
  const pieces = pieceSummary(view, self, PIECE_BONUS);
  const [copied, setCopied] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  useScreenEntry('lobby-heading');
  const sent: Send = (ok) => {
    onNotice(ok ? null : NOT_CONNECTED);
  };

  const copy = async () => {
    const url = inviteLink(window.location.href, view.code);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(view.code);
      setLink(null);
    } catch {
      setLink(url);
    }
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
      </header>
      <div className="frame panel form-panel">
        <div className="frame room-code">
          <div>
            <span className="subtle">방 코드</span>
            <strong id="lobby-code">{view.code}</strong>
          </div>
          <button
            type="button"
            className="frame secondary"
            id="copy-room"
            onClick={() => void copy()}
          >
            {copied === view.code ? '링크 복사 완료' : '초대 링크'}
          </button>
        </div>
        {link !== null && (
          <input
            id="invite-link"
            type="url"
            aria-label="초대 링크"
            readOnly
            value={link}
            autoFocus
            onFocus={(event) => {
              event.currentTarget.select();
            }}
          />
        )}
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
  const toggle = (
    <button
      type="button"
      className="frame secondary seat-button"
      aria-label={`${String(slot)}번 자리 ${player ? '봇 빼기' : '봇 추가'}`}
      onClick={() => {
        onSent(session.send({ type: 'room.seat', slot, occupied: !player }));
      }}
    >
      {player ? '빼기' : '＋ 봇 추가'}
    </button>
  );
  return (
    <li className={player ? undefined : 'vacant'}>
      <span className="seat-number">{String(slot).padStart(2, '0')}</span>
      <span className="seat-name">{player ? seatName(player, view.selfId) : '빈자리'}</span>
      {seat.host && <span className="subtle">방장</span>}
      {player?.bot && !host && <span className="subtle">{seat.levelLabel}</span>}
      {host && !player && toggle}
      {host && player?.bot && (
        <div className="seat-bot-actions">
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
          {toggle}
        </div>
      )}
    </li>
  );
}

const botDefaultLabel = (view: RoomView) =>
  BOT_LEVELS.find(({ id }) => id === (view.settings.botDifficulty ?? 'normal'))?.label ?? '';
