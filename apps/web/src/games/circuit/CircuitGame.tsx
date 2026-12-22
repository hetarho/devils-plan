import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { AtlasSprite } from '../../results/AtlasSprite.tsx';
import { FX, FX_ATLAS, burst, sound } from '../../ui/effects.ts';
import { still } from '../../ui/motion.ts';
import {
  FACE_SHOWS,
  OPENING_START,
  OPENING_STEP,
  RULES,
  TILE_RADIUS,
  actingOrder,
  actionFor,
  arrows,
  costOf,
  costText,
  eventText,
  hintText,
  records,
  spot,
  turnKey,
  turnedBy,
} from './circuit-model.ts';
import type { CircuitAction, CircuitEvent, CircuitSeat, CircuitView } from './circuit-model.ts';

// Russian Roulette in the play shell (T169, GAMES-9, DESIGN-7): the signal ring with its seats and my tools under it.
// The shell draws the frame, the clock and the game information; this gives it the table and the records, with the
// legacy class names so the ported CSS applies (public/roulette-view.js). Every control sends the action the legacy
// control sent; reduced motion removes the motion and keeps every fact.

export interface CircuitParts {
  table: ReactNode;
  /** The seats, the record and the rules: consulted, so they belong to the game information. */
  info: ReactNode;
}

/** Sends one action for the turn the table was drawn for; the server refuses it privately when it is late (PLAY-8). */
export type OnCircuitPlay = (turn: string, action: CircuitAction) => unknown;

/** How long a new action's chip stays marked as fresh. */
const FRESH_MS = 2200;

const label = (seat: CircuitSeat, selfId: string) => (seat.id === selfId ? '내 자리' : seat.name);

// Unshaded silhouettes stay readable on the smallest action badge and use the same shapes in every theme.
const signPaths: Partial<Record<string, string>> = {
  public: 'M2 12Q12 2 22 12Q12 22 2 12Z M15 12a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
  private: 'M6 11h12v10H6z M9 11V7a3 3 0 0 1 6 0v4 M12 15v2',
  rotate1: 'M4 19A13 13 0 0 1 17 6h3 M16 2l4 4-4 4',
  rotate2: 'M4 10a8 8 0 0 1 15-4l2 4 M21 4v6h-6 M20 14a8 8 0 0 1-15 4l-2-4 M3 20v-6h6',
  swap: 'M3 8h17l-5-5 M21 16H4l5 5',
  pass: 'M4 9c0 4 16 4 16 0 M4 13c0 4 16 4 16 0 M4 17c0 4 16 4 16 0V7 M4 7v10 M4 7c0-4 16-4 16 0S4 11 4 7Z',
};
const sealedSign = 'M3 6h18v12H3z M3 6l9 7 9-7';

function RouletteSign({ tool, className }: { tool: string | undefined; className: string }) {
  const path = tool !== undefined && Object.hasOwn(signPaths, tool) ? signPaths[tool] : undefined;
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d={path ?? sealedSign}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Chip({ entry, fresh }: { entry: CircuitEvent; fresh: boolean }) {
  const classes = ['roulette-chip'];
  if (entry.tool === 'pass') classes.push('is-pass');
  if (fresh) classes.push('is-fresh');
  return (
    <span className={classes.join(' ')} data-tool={entry.tool}>
      <RouletteSign tool={entry.tool} className="roulette-chip-art" />
      <span className="roulette-chip-label">{entry.label}</span>
    </span>
  );
}

function SeatMark({
  circuit,
  seat,
  selfId,
  fresh,
}: {
  circuit: CircuitView;
  seat: CircuitSeat;
  selfId: string;
  fresh: boolean;
}) {
  const place = spot(seat.position, circuit.tileCount);
  const latest = circuit.log.at(-1);
  const result = circuit.result?.find((player) => player.id === seat.id);
  const classes = ['roulette-seat'];
  if (place.upper) classes.push('is-above');
  if (place.side) classes.push(`is-${place.side}`);
  const acting = seat.id === circuit.activeId;
  if (acting) classes.push('is-acting');
  return (
    <div
      className={classes.join(' ')}
      aria-hidden="true"
      style={
        {
          left: `${String(place.x)}%`,
          top: `${String(place.y)}%`,
          '--order': seat.tile - 1,
        } as CSSProperties
      }
    >
      {result && (
        <AtlasSprite
          url={FX_ATLAS}
          frame={result.survived ? FX.laurel : FX.prison}
          className={`roulette-stamp ${result.survived ? 'is-pass' : 'is-caught'}`}
        />
      )}
      {acting && <i className="roulette-halo" />}
      <span className="roulette-plate">
        {!circuit.result && <b className="roulette-order">{String(actingOrder(circuit, seat))}</b>}
        <span className="roulette-plate-name">{label(seat, selfId)}</span>
        {latest?.actor === seat.id && <Chip entry={latest} fresh={fresh} />}
      </span>
    </div>
  );
}

function Hub({ circuit, selfId }: { circuit: CircuitView; selfId: string }) {
  if (circuit.result) {
    // At the end the hub tells me my own result, the moment my tile is opened.
    const mine = circuit.result.find((player) => player.id === selfId);
    const seat = circuit.seats.find((entry) => entry.id === selfId);
    return (
      <div
        className="roulette-hub is-result"
        style={seat ? ({ '--order': seat.tile - 1 } as CSSProperties) : undefined}
      >
        <span className="roulette-hub-end">{mine ? '내 결과' : '결과'}</span>
        <b className="roulette-hub-result">{mine ? (mine.survived ? '통과' : '벌점') : '공개'}</b>
      </div>
    );
  }
  return (
    <div className="roulette-hub">
      <span className="roulette-hub-count">
        {Array.from({ length: circuit.penaltyCount }, (_, index) => (
          <span key={index} className="roulette-hub-tile" aria-hidden="true">
            ×
          </span>
        ))}
        <span className="roulette-hub-word">벌점 타일</span>
        <b>{String(circuit.penaltyCount)}</b>
      </span>
      <span className="roulette-hub-end">{`${String(circuit.exhaustionLimit)}명 소진 시 공개`}</span>
    </div>
  );
}

function Seats({
  circuit,
  selfId,
  known,
}: {
  circuit: CircuitView;
  selfId: string;
  known: ReadonlyMap<number, boolean>;
}) {
  return (
    <ol className="roulette-seats" aria-label="시계 방향 참가자 자리">
      {circuit.seats.map((seat) => {
        const actor = seat.id === circuit.activeId;
        const result = circuit.result?.find((player) => player.id === seat.id);
        const name = seat.name + (seat.id === selfId ? ' (나)' : seat.bot ? ' (봇)' : '');
        let status = '';
        if (result) status = result.survived ? ' · 통과' : ' · 벌점';
        else if (known.has(seat.tile)) {
          status = known.get(seat.tile) ? ' · 확인 기록 벌점' : ' · 확인 기록 안전';
        }
        return (
          <li key={seat.id} {...(actor ? { 'aria-current': 'true' as const } : {})}>
            <strong>{`${String(seat.position + 1)}번 자리 · ${name}`}</strong>
            <span className="subtle">
              {`${String(seat.tile)}번 타일`}
              <span
                className="roulette-verdict"
                style={{ '--order': seat.tile - 1 } as CSSProperties}
              >
                {status}
              </span>
            </span>
            {actor && <small>현재 차례</small>}
          </li>
        );
      })}
    </ol>
  );
}

export function CircuitGame({
  circuit,
  selfId,
  onPlay,
  children,
}: {
  circuit: CircuitView;
  selfId: string;
  onPlay: OnCircuitPlay;
  children: (parts: CircuitParts) => ReactNode;
}) {
  const [tool, setTool] = useState<string | undefined>(circuit.choosing ? 'swap' : undefined);
  const [tile, setTile] = useState<number | undefined>(undefined);
  const [amount, setAmount] = useState(1);
  const [sending, setSending] = useState(false);
  const [fresh, setFresh] = useState(false);
  // A new turn, or the exchange choice opening, drops what was being picked.
  const stage = `${String(circuit.turn)}/${String(circuit.choosing)}`;
  const [seen, setSeen] = useState(stage);
  if (seen !== stage) {
    setSeen(stage);
    setTool(circuit.choosing ? 'swap' : undefined);
    setTile(undefined);
  }

  const ring = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const before = useRef<
    | {
        positions: number[];
        known: Map<number, boolean>;
        opened: boolean;
        turns: number;
        seats: string;
      }
    | undefined
  >(undefined);
  const timers = useRef<number[]>([]);
  const known = records(circuit);
  const seatIds = circuit.seats.map((seat) => seat.id).join();

  useEffect(() => {
    const waiting = timers.current;
    return () => {
      for (const timer of waiting) window.clearTimeout(timer);
    };
  }, []);

  // What the arrival of a new view plays: a new action's chip, the ring's turn, a tile flipped by a check, and the
  // ending that opens one tile at a time. Nothing moves for viewers who asked for less motion.
  useLayoutEffect(() => {
    const previous = before.current;
    const board = ring.current;
    before.current = {
      positions: circuit.positions,
      known: new Map(known),
      opened: Boolean(circuit.opened),
      turns: circuit.log.length,
      seats: seatIds,
    };
    if (!previous || !board) return;
    // A drawing of another game, or of this one from further back, is nothing to move on from.
    const continues = previous.seats === seatIds && previous.turns <= circuit.log.length;
    if (!continues) return;
    const root = board.closest('.roulette-table')?.parentElement ?? board;
    const tokens = [...board.querySelectorAll<HTMLElement>('.roulette-token')];
    if (!circuit.result && circuit.log.length > previous.turns) {
      setFresh(true);
      timers.current.push(
        window.setTimeout(() => {
          setFresh(false);
        }, FRESH_MS),
      );
    }
    const count = circuit.tileCount;
    const turned = turnedBy(previous.positions, circuit.positions);
    if (turned && !still()) {
      // Each tile rides round the ring to its new place. The nameplates belong to the seats and stay put.
      const reach = (board.clientWidth * TILE_RADIUS) / 100;
      for (const [index, token] of tokens.entries()) {
        const end = (index * 2 * Math.PI) / count - Math.PI / 2;
        const arc = Array.from({ length: 13 }, (_, step) => {
          const angle = end - (1 - step / 12) * ((turned * 2 * Math.PI) / count);
          return {
            translate: `calc(-50% + ${String(reach * (Math.cos(angle) - Math.cos(end)))}px) calc(-50% + ${String(reach * (Math.sin(angle) - Math.sin(end)))}px)`,
          };
        });
        token.animate(arc, { duration: 380 + turned * 190, easing: 'ease-in-out' });
      }
    }
    if (turned) sound('turn');
    if (circuit.opened && !previous.opened) {
      // The ending opens one tile at a time from tile 1. Tiles this viewer had already checked only light up.
      const targets = [root, document.querySelector('#table-info')].filter(
        (node): node is Element => node !== null,
      );
      for (const node of targets) node.classList.add('roulette-opening');
      for (const token of tokens) {
        token.classList.toggle('was-known', previous.known.has(Number(token.dataset.tile)));
      }
      for (const { tile: opened, penalty } of circuit.opened) {
        timers.current.push(
          window.setTimeout(
            () => {
              sound(penalty ? 'bad' : 'flip');
            },
            (opened - 1) * OPENING_STEP + OPENING_START + FACE_SHOWS,
          ),
        );
      }
      // My own seat bursts as its stamp lands.
      const mine = circuit.seats.find((seat) => seat.id === selfId);
      const result = circuit.result?.find((player) => player.id === selfId);
      const myToken = mine && tokens.find((token) => token.dataset.tile === String(mine.tile));
      if (mine && myToken && result) {
        timers.current.push(
          window.setTimeout(
            () => {
              burst(myToken, result.survived ? 'sparkle' : 'shatter');
            },
            (mine.tile - 1) * OPENING_STEP + OPENING_START + FACE_SHOWS,
          ),
        );
      }
      timers.current.push(
        window.setTimeout(
          () => {
            for (const node of targets) node.classList.remove('roulette-opening');
          },
          count * OPENING_STEP + OPENING_START + 1000,
        ),
      );
      return;
    }
    for (const token of tokens) {
      const number = Number(token.dataset.tile);
      if (!known.has(number) || previous.known.get(number) === known.get(number)) continue;
      token.classList.add('roulette-flip');
      sound('flip');
    }
    // The flip class is for one turn of the animation.
  }, [circuit]);

  const active = circuit.activeId === selfId;
  const seated = circuit.seats.some((seat) => seat.id === selfId);
  const mySeat = circuit.seats.find((seat) => seat.id === selfId);
  const credits = circuit.credits ?? 0;
  const action = tool === undefined ? undefined : circuit.tools[tool];
  const picking = Boolean(action) && (Boolean(action?.pair) || circuit.choosing);
  const next = tile === undefined ? undefined : (tile + 1) % circuit.tileCount;
  const spend = action ? (action.cost ?? amount) : undefined;

  const send = () => {
    if (busy.current || tool === undefined) return;
    busy.current = true;
    setSending(true);
    void Promise.resolve(onPlay(turnKey(circuit), actionFor(circuit, tool, tile, amount))).finally(
      () => {
        busy.current = false;
        setSending(false);
      },
    );
  };

  const arrowList =
    active && !circuit.choosing ? arrows(circuit.tileCount, action?.steps, mySeat?.position) : [];
  const waitingFor = circuit.seats.find((seat) => seat.id === circuit.activeId);

  const tableNode = (
    <div className="roulette-table">
      <div ref={ring} className="roulette-ring">
        <svg className="roulette-arrows" viewBox="0 0 100 100" aria-hidden="true">
          {arrowList.length > 0 && (
            <defs>
              <marker
                id="roulette-arrow-head"
                viewBox="0 0 10 10"
                refX="6"
                refY="5"
                markerWidth="3.2"
                markerHeight="3.2"
                orient="auto"
              >
                <path d="M0 0 L10 5 L0 10 z" />
              </marker>
            </defs>
          )}
          {arrowList.map((arrow) => (
            <g key={arrow.d}>
              <path
                d={arrow.d}
                markerEnd="url(#roulette-arrow-head)"
                {...(arrow.mine ? { className: 'is-mine' } : {})}
              />
              {arrow.start && (
                <circle
                  cx={arrow.start.x}
                  cy={arrow.start.y}
                  r="1.3"
                  className="roulette-arrow-start"
                />
              )}
            </g>
          ))}
        </svg>
        {Array.from({ length: circuit.tileCount }, (_, index) => {
          const position = circuit.positions[index] ?? index + 1;
          const seat = circuit.seats.find((entry) => entry.position === index);
          const place = spot(index, circuit.tileCount);
          const observed = known.get(position);
          const opened = circuit.opened?.find((entry) => entry.tile === position);
          const face = opened ? opened.penalty : observed;
          const classes = ['roulette-token'];
          if (face !== undefined) classes.push(face ? 'is-penalty' : 'is-safe');
          if (seat?.id === selfId) classes.push('is-mine');
          if (position === 1) classes.push('is-start');
          if (tile !== undefined && picking && (index === tile || index === next)) {
            classes.push('is-preview');
          }
          const name = seat ? label(seat, selfId) : '빈자리';
          const turnMark = seat?.id === circuit.activeId ? ' · 현재 차례' : '';
          return (
            <button
              key={position}
              type="button"
              className={classes.join(' ')}
              data-tile={position}
              disabled={!active || !picking}
              aria-label={`${String(position)}번 신호 타일 · ${name}${turnMark}${position === 1 ? ' · 공개 시작' : ''}`}
              style={
                {
                  left: `${String(place.x)}%`,
                  top: `${String(place.y)}%`,
                  '--order': position - 1,
                } as CSSProperties
              }
              onClick={() => {
                setTile(index);
              }}
            >
              {position}
              {face !== undefined && (
                <span className="roulette-token-mark" aria-hidden="true">
                  {face ? '✕' : '✓'}
                </span>
              )}
            </button>
          );
        })}
        <Hub circuit={circuit} selfId={selfId} />
        {circuit.seats.map((seat) => (
          <SeatMark key={seat.id} circuit={circuit} seat={seat} selfId={selfId} fresh={fresh} />
        ))}
      </div>
      <div className="roulette-tools">
        {!circuit.result && (
          <div
            className="roulette-tool-tray"
            role="group"
            aria-label="사용할 도구"
            inert={!active || circuit.choosing}
          >
            {Object.entries(circuit.tools).map(([id, item]) => {
              const short = costOf(item) > credits;
              return (
                <button
                  key={id}
                  type="button"
                  className="roulette-tool"
                  data-tool={id}
                  disabled={short}
                  aria-pressed={id === tool}
                  aria-label={`${item.label} ${costText(item)} 크레딧${short ? ' · 크레딧 부족' : ''}`}
                  onClick={() => {
                    setTool(id);
                    setTile(undefined);
                  }}
                >
                  <RouletteSign tool={id} className="roulette-tool-icon" />
                  <span className="roulette-tool-name">{item.label}</span>
                  <span className="roulette-cost">
                    <span className="roulette-cost-coins">
                      {Array.from({ length: costOf(item) }, (_, index) => (
                        <i key={index} className="roulette-cost-coin" aria-hidden="true" />
                      ))}
                    </span>
                    <b>{costText(item)}</b>
                    {short && <em>부족</em>}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <div className="roulette-act">
          {active ? (
            <>
              {!circuit.choosing && (
                <div
                  className="roulette-amount"
                  role="group"
                  aria-label="적립 크레딧"
                  hidden={tool !== 'swap'}
                >
                  {Array.from(
                    { length: Math.min(credits, circuit.tools.swap?.max ?? 0) },
                    (_, index) => index + 1,
                  ).map((count) => (
                    <button
                      key={count}
                      type="button"
                      className="roulette-coin"
                      aria-label={`크레딧 ${String(count)}개 적립`}
                      aria-pressed={amount === count}
                      onClick={() => {
                        setAmount(count);
                      }}
                    >
                      {String(count)}
                    </button>
                  ))}
                </div>
              )}
              <p className="roulette-hint" role="status">
                {hintText(circuit, action, tile)}
              </p>
            </>
          ) : (
            <p className="roulette-waiting" role="status">
              {circuit.result ? (
                <>
                  <b>타일 공개</b>
                  <span>게임이 끝났어요</span>
                </>
              ) : (
                <>
                  <b>{waitingFor ? waitingFor.name : '다음 차례'}</b>
                  <span>차례 · 대기</span>
                </>
              )}
            </p>
          )}
        </div>
        <div className="roulette-foot">
          <p className="roulette-credits">
            {seated ? (
              <>
                <RouletteSign tool="pass" className="roulette-credits-art" />
                <span className="roulette-credits-word">내 크레딧</span>
                <b>{String(credits)}</b>개
              </>
            ) : (
              '관전 중이에요.'
            )}
          </p>
          {active && (
            <button
              type="button"
              className="frame primary"
              disabled={!action || (picking && tile === undefined) || sending}
              {...(circuit.choosing
                ? {}
                : { 'aria-label': '도구 사용', 'aria-describedby': 'roulette-left' })}
              onClick={send}
            >
              {circuit.choosing ? '두 타일 맞바꾸기' : '도구 사용'}
              {!circuit.choosing && (
                <small id="roulette-left" className="roulette-left">
                  {spend === undefined
                    ? '도구를 고르세요'
                    : `남는 크레딧 ${String(credits - spend)}`}
                </small>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );

  const info = (
    <div className="match-info roulette-info">
      <Seats circuit={circuit} selfId={selfId} known={known} />
      {circuit.opened && (
        <>
          <h3>타일 공개</h3>
          <ol className="roulette-history roulette-opened" aria-label="타일 공개 순서">
            {circuit.opened.map(({ tile: number, id, penalty }) => {
              const seat = circuit.seats.find((entry) => entry.id === id);
              return (
                <li key={number} style={{ '--order': number - 1 } as CSSProperties}>
                  <strong>
                    {`${String(number)}번 타일 · ${seat ? seat.name + (id === selfId ? ' (나)' : '') : '빈자리'}`}
                  </strong>
                  <span>{penalty ? '벌점 타일' : '안전'}</span>
                </li>
              );
            })}
          </ol>
        </>
      )}
      <details className="roulette-rules">
        <summary>진행 규칙</summary>
        {RULES(circuit).map((rule) => (
          <p key={rule}>{rule}</p>
        ))}
      </details>
      <h3>행동 기록</h3>
      <ol className="roulette-history">
        {circuit.log.length === 0 && <li>첫 행동을 기다리는 중이에요.</li>}
        {[...circuit.log].reverse().map((event, index) => (
          <li key={`${String(event.turn)}/${event.actor}/${String(index)}`}>
            <strong>{event.name}</strong>
            <span>{eventText(event)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
  return <>{children({ table: tableNode, info })}</>;
}
