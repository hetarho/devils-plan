import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { OnPlay } from '../../match/match-view.ts';
import { AtlasSprite } from '../../results/AtlasSprite.tsx';
import type { Session } from '../../net/session.ts';
import {
  HOLD_BID_ATLAS,
  holdBidClock,
  holdBidResult,
  holdBidTenth,
  holdBidVerdict,
  mayHold,
} from './hold-bid-model.ts';
import type { HoldBidView } from './hold-bid-model.ts';
import './hold-bid.css';
import './hold-bid-seats.css';

const stages = {
  gather: '버튼을 누르세요',
  count: '카운트',
  bid: '입찰 진행 중',
  result: '경매 결과',
  finished: '마지막 경매',
};

function ElapsedBoard({ table, serverTime }: { table: HoldBidView['table']; serverTime: number }) {
  const [sample, setSample] = useState(serverTime);
  const { stage } = table;
  useEffect(() => {
    setSample(serverTime);
    if (stage !== 'count' && stage !== 'bid') return;
    const receivedAt = performance.now();
    const ticker = window.setInterval(() => {
      setSample(serverTime + performance.now() - receivedAt);
    }, 50);
    return () => {
      window.clearInterval(ticker);
    };
  }, [serverTime, stage]);

  const { count, tenths } = holdBidClock(table, Math.max(serverTime, sample));
  return (
    <div className="hold-bid-clock">
      <span data-hold-bid-phase={stage}>
        {count === null ? stages[stage] : `카운트 ${String(count)}초`}
      </span>
      <strong role="timer" aria-label="입찰 경과">
        {holdBidTenth(tenths)}초
      </strong>
    </div>
  );
}

type Input = { kind: 'pointer'; id: number } | { kind: 'keyboard' };
interface Press {
  input: Input;
  turn: string;
  button: HTMLButtonElement;
}

function HoldButton({
  game,
  onPlay,
  send,
}: {
  game: HoldBidView;
  onPlay: OnPlay;
  send: Session['send'];
}) {
  const active = useRef<Press | null>(null);
  const [pressedTurn, setPressedTurn] = useState<string>();
  const { turn, table } = game;
  const canPress = mayHold(game);

  const release = useCallback(() => {
    const press = active.current;
    if (!press) return;
    active.current = null;
    setPressedTurn(undefined);
    if (press.turn === turn) onPlay(press.button, turn, { type: 'release' });
    if (press.input.kind === 'pointer' && press.button.hasPointerCapture(press.input.id)) {
      press.button.releasePointerCapture(press.input.id);
    }
  }, [onPlay, turn]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'hidden') return;
      release();
      send({ type: 'visibility', state: 'hidden' });
    };
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [release, send]);

  function press(button: HTMLButtonElement, input: Input) {
    if (!canPress || active.current || document.visibilityState === 'hidden') return false;
    if (!onPlay(button, turn, { type: 'hold' })) return false;
    active.current = { input, turn, button };
    setPressedTurn(turn);
    return true;
  }

  function releasePointer(id: number) {
    const input = active.current?.input;
    if (input?.kind === 'pointer' && input.id === id) release();
  }

  const pressed = pressedTurn === turn;
  return (
    <button
      type="button"
      className="hold-bid-button"
      aria-pressed={pressed}
      aria-disabled={!canPress && !pressed}
      tabIndex={table.me ? 0 : -1}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        const button = event.currentTarget;
        button.focus({ preventScroll: true });
        if (press(button, { kind: 'pointer', id: event.pointerId })) {
          button.setPointerCapture(event.pointerId);
        }
      }}
      onPointerUp={(event) => {
        releasePointer(event.pointerId);
      }}
      onPointerCancel={(event) => {
        releasePointer(event.pointerId);
      }}
      onLostPointerCapture={(event) => {
        releasePointer(event.pointerId);
      }}
      onKeyDown={(event) => {
        if (event.key !== ' ') return;
        event.preventDefault();
        if (!event.repeat) press(event.currentTarget, { kind: 'keyboard' });
      }}
      onKeyUp={(event) => {
        if (event.key !== ' ') return;
        event.preventDefault();
        if (active.current?.input.kind === 'keyboard') release();
      }}
      onBlur={release}
      onContextMenu={(event) => {
        event.preventDefault();
      }}
    >
      <AtlasSprite url={HOLD_BID_ATLAS} frame={table.me?.index ?? 0} />
      <span>누르고 있기</span>
    </button>
  );
}

export function HoldBidGame({
  game,
  serverTime,
  onPlay,
  send,
  children,
}: {
  game: HoldBidView;
  serverTime: number;
  onPlay: OnPlay;
  send: Session['send'];
  children: (parts: { table?: ReactNode; info?: ReactNode }) => ReactNode;
}) {
  const { table } = game;
  const { name, verdict } = holdBidVerdict(table);
  return children({
    table:
      table.stage === 'finished' ? undefined : (
        <section className="hold-bid-table" aria-label="버티는 손 테이블">
          <div className="hold-bid-board">
            <ElapsedBoard table={table} serverTime={serverTime} />
            <p className="hold-bid-result" role="status">
              {name && <b title={name}>{name}</b>}
              {verdict && <span>{verdict}</span>}
            </p>
          </div>
          <HoldButton game={game} onPlay={onPlay} send={send} />
          <ul className="hold-bid-seats" aria-label="승리 표식">
            {table.seats.map((seat, index) => (
              <li
                className="hold-bid-seat"
                key={seat.id}
                data-me={index === table.me?.index ? '' : undefined}
                data-winner={
                  table.stage === 'result' && seat.id === table.last?.winner ? '' : undefined
                }
              >
                <b title={seat.name}>{seat.name}</b>
                <span
                  className="hold-bid-markers"
                  aria-label={`승리 표식 ${String(seat.markers)}개`}
                >
                  <i className="hold-bid-marker" aria-hidden="true" />
                  <span>{seat.markers}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ),
    info: (
      <div className="match-info">
        {table.stage === 'finished' && table.last && <p>{holdBidResult(table)}</p>}
        <p>{game.help}</p>
      </div>
    ),
  });
}
