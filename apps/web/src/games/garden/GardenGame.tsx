import { useThemeImageAssets } from '../../themes/preference.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent, ReactNode } from 'react';
import {
  GARDEN_COLORS,
  GARDEN_TILES,
  PARK_HEIGHT,
  PARK_WIDTH,
  CANVAS_LABEL,
  RULES,
  TOGETHER,
  gardenChoices,
  gardenTerrain,
  moveCursor,
  orderRow,
  previewOf,
  scoreRows,
  tileFootprint,
  trayText,
  turnLine,
} from './garden-model.ts';
import type { GardenMove, Park } from './garden-model.ts';
import type { ParkRenderer } from './garden-flat.ts';
import './garden.css';

// Garden in the play shell (T175, GAMES-12, DESIGN-7): the shared park, the turn line and the order strip, and the
// tray where my move sits (the tile draft, the sealed choices, the pairing, the placement tools and the share). The
// shell draws the frame, the clock and the game information; this gives it the park and the rules, with the legacy
// class names so the ported CSS applies (public/garden-view.js). Every control sends the move the legacy control
// sent. The 3D scene is loaded with this screen only (ARCH-10) and a browser without WebGL gets the flat park.

export interface GardenParts {
  table: ReactNode;
  /** The rules, the earlier look at choices 6-8 and the scores: consulted, so they belong to the game information. */
  info: ReactNode;
}

/** Sends one move for the park turn it was drawn for; the engine refuses a late one and the server tells its author privately (PLAY-8). */
export type OnGardenPlay = (gardenTurn: number, move: GardenMove) => unknown;

interface Spot {
  x: number;
  y: number;
}
interface Held {
  pointer: number;
  x: number;
  y: number;
  moved: boolean;
}

function TileModel({
  value,
  rotation = 0,
  trim = [],
}: {
  value: number;
  rotation?: number;
  trim?: readonly number[];
}) {
  const cells = tileFootprint(value, rotation, trim);
  const style = {
    '--cols': Math.max(...cells.map((cell) => cell.x)) + 1,
    '--rows': Math.max(...cells.map((cell) => cell.y)) + 1,
  } as CSSProperties;
  // The numbered square is too small for its digits, so it shows a flat sign and the number stands beside the tile.
  return (
    <>
      <span className="garden-mini-tile" aria-hidden="true" style={style}>
        {cells.map(({ x, y, mark }) => (
          <span
            key={`${String(x)},${String(y)}`}
            className={
              mark === 'o'
                ? 'garden-mini-hole'
                : mark === '@'
                  ? 'garden-mini-grass garden-mini-mark'
                  : 'garden-mini-grass'
            }
            style={{ gridColumn: x + 1, gridRow: y + 1 }}
          />
        ))}
      </span>
      <b className="garden-tile-value">{value}</b>
    </>
  );
}

export function GardenGame({
  garden: park,
  selfId,
  onPlay,
  children,
}: {
  garden: Park;
  selfId: string;
  onPlay: OnGardenPlay;
  children: (parts: GardenParts) => ReactNode;
}) {
  const table = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const order = useRef<HTMLOListElement>(null);
  const drag = useRef<Held | null>(null);
  const working = useRef(false);

  const [renderer, setRenderer] = useState<ParkRenderer | null>(null);
  const [rendererKind, setKind] = useState<'webgl' | 'flat'>('webgl');
  const imageAssets = useThemeImageAssets();
  const kind = imageAssets ? rendererKind : 'flat';
  const [straight, setStraight] = useState(false);
  const [selected, setSelected] = useState<Spot | null>(null);
  const [hover, setHover] = useState<Spot | null>(null);
  const [holding, setHolding] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [trim, setTrim] = useState<number[]>([]);
  const [choice, setChoice] = useState<number | undefined>(undefined);
  const [passArmed, setPassArmed] = useState(false);
  const [share, setShare] = useState<number | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  // A new park turn drops the draft: the selected spot, the turn of the tile, the cuts and the choice.
  const [seenTurn, setSeenTurn] = useState(park.turn);
  if (seenTurn !== park.turn) {
    setSeenTurn(park.turn);
    setSelected(null);
    setHover(null);
    setHolding(false);
    setRotation(0);
    setTrim([]);
    setChoice(undefined);
    setPassArmed(false);
    setShare(undefined);
    drag.current = null;
  }

  const me = park.seats.find((seat) => seat.id === selfId);
  const myTurn = Boolean(me) && park.activeId === me?.id;
  const boardTurn = myTurn && (park.phase === 'place' || park.phase === 'install');
  const choices = useMemo(() => gardenChoices(park.rivalLimit), [park.rivalLimit]);
  const terrain = useMemo(
    () => gardenTerrain(park.features, park.placements),
    [park.features, park.placements],
  );
  const cursor = holding ? hover : (selected ?? hover);
  const shown = useMemo(
    () =>
      me
        ? previewOf(park, me, terrain, cursor, rotation, trim, !holding && !selected && !!cursor)
        : { preview: null, status: '', invalid: false },
    [park, me, terrain, cursor, rotation, trim, holding, selected],
  );
  const { preview } = shown;

  // The renderer: the lit scene when the browser has WebGL, the flat park when it does not. The canvas is made again
  // for the flat one, since a canvas that failed to give a WebGL context cannot give a 2D one.
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    const life = { dead: false };
    let made: ParkRenderer | undefined;
    void (async () => {
      let next: ParkRenderer;
      try {
        next =
          kind === 'webgl'
            ? (await import('./garden-3d.ts')).createGarden3D(node)
            : (await import('./garden-flat.ts')).createGardenFlat(node);
      } catch {
        if (!life.dead && kind === 'webgl') setKind('flat');
        return;
      }
      if (life.dead) {
        next.destroy();
        return;
      }
      made = next;
      setRenderer(next);
    })();
    return () => {
      life.dead = true;
      made?.destroy();
      setRenderer(null);
    };
  }, [kind]);

  useEffect(() => {
    renderer?.setBoard(park.features, park.placements);
    // The park is rebuilt when its content count changes, as the legacy did on a new turn.
  }, [renderer, park.turn, park.features.length, park.placements.length]);
  useEffect(() => {
    renderer?.setPreview(preview, me?.color, me?.tile ?? null);
  }, [renderer, preview, me?.color, me?.tile]);

  // The seat whose move it is stays in view on a narrow strip.
  const current = park.order.findIndex((id) =>
    TOGETHER.has(park.phase) ? park.pending.includes(id) : id === park.activeId,
  );
  useEffect(() => {
    const strip = order.current;
    const item = strip?.children[current] as HTMLElement | undefined;
    if (strip && item && !TOGETHER.has(park.phase)) {
      strip.scrollLeft = item.offsetLeft - strip.offsetLeft - 8;
    }
  }, [current, park.phase, park.turn]);

  const send = async (move: GardenMove) => {
    if (!myTurn || working.current) return;
    working.current = true;
    setBusy(true);
    try {
      await onPlay(park.turn, move);
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  const commit = (at: Spot | null = selected) => {
    if (!at || !me || !boardTurn || drag.current) return;
    const result = previewOf(park, me, terrain, at, rotation, trim, false).preview;
    if (!result?.valid) return;
    void send(
      park.phase === 'install'
        ? { action: 'install', x: result.x, y: result.y }
        : { action: 'place', x: result.x, y: result.y, rotation, trim },
    );
  };

  const rotate = () => {
    if (!myTurn || park.phase !== 'place') return;
    setRotation((value) => (value + 1) % 4);
  };

  const startHold = (event: PointerEvent<HTMLElement>) => {
    if (!boardTurn || busy || !event.isPrimary || event.button !== 0) return;
    const source = event.currentTarget;
    if (source !== canvas.current) event.preventDefault();
    source.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    setHolding(true);
    setHover(renderer?.pick(event.clientX, event.clientY) ?? null);
  };
  const moveHold = (event: PointerEvent<HTMLElement>) => {
    const held = drag.current;
    if (!boardTurn || (!held && (selected || event.pointerType === 'touch'))) return;
    if (held && held.pointer !== event.pointerId) return;
    if (held) held.moved ||= Math.hypot(event.clientX - held.x, event.clientY - held.y) > 5;
    const cell = renderer?.pick(event.clientX, event.clientY) ?? null;
    if (cell?.x === hover?.x && cell?.y === hover?.y) return;
    setHover(cell);
  };
  const endHold = (event: PointerEvent<HTMLElement>) => {
    const held = drag.current;
    if (held?.pointer !== event.pointerId) return;
    drag.current = null;
    setHolding(false);
    setHover(null);
    const target = renderer?.pick(event.clientX, event.clientY) ?? null;
    if (target) setSelected(target);
    // Dragging to a valid square and releasing places the piece directly (GAMES-12).
    if (held.moved && target) commit(target);
  };
  const cancelHold = () => {
    drag.current = null;
    setHolding(false);
    setHover(null);
  };
  const pointer = {
    onPointerDown: startHold,
    onPointerMove: moveHold,
    onPointerUp: endHold,
    onPointerCancel: cancelHold,
    onLostPointerCapture: (event: PointerEvent<HTMLElement>) => {
      if (drag.current?.pointer === event.pointerId) cancelHold();
    },
    onPointerLeave: () => {
      if (!drag.current && hover) cancelHold();
    },
  };

  // Keys act on the park while it is mine: R turns the tile, arrows move the cursor, Enter places, Escape clears.
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event) => {
    const inside = table.current?.contains(event.target as Node | null) ?? false;
    if ((!drag.current && !inside) || !boardTurn) return;
    if (park.phase === 'place' && event.key.toLowerCase() === 'r') {
      event.preventDefault();
      rotate();
    } else if (event.target === canvas.current) {
      const next = moveCursor(selected ?? hover, event.key);
      if (next) {
        event.preventDefault();
        setSelected(next);
        setHover(null);
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        commit();
      } else if (event.key === 'Escape') {
        setSelected(null);
        cancelHold();
      }
    }
  };
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      keys.current(event);
    };
    document.addEventListener('keydown', listen);
    return () => {
      document.removeEventListener('keydown', listen);
    };
  }, []);

  const choosing = park.phase === 'choose';
  const group = TOGETHER.has(park.phase);
  const decision = park.phase in choices ? choices[park.phase as keyof typeof choices] : undefined;
  const text = trayText(park, me, choices);
  const placing = park.phase === 'place';
  const cutCells = me?.tile ? tileFootprint(me.tile, rotation) : [];

  const tools = () => {
    if (!me) return null;
    if (choosing) {
      return (
        <>
          {GARDEN_TILES.map(({ value }) => (
            <button
              key={value}
              type="button"
              className="garden-tile-choice"
              aria-label={`${String(value)}번 타일`}
              aria-pressed={choice === value}
              disabled={!myTurn}
              onClick={() => {
                setChoice(value);
              }}
            >
              <TileModel value={value} />
            </button>
          ))}
          <button
            type="button"
            className="garden-action garden-confirm"
            hidden={!myTurn}
            disabled={choice === undefined || busy}
            onClick={() => {
              if (choice !== undefined) void send({ action: 'choose', tile: choice });
            }}
          >
            이 타일 고르기
          </button>
        </>
      );
    }
    if (myTurn && decision) {
      return decision.options.map(({ value, label, detail }) => (
        <button
          key={value}
          type="button"
          className="garden-action garden-choice"
          disabled={busy}
          onClick={() => void send({ action: 'decide', value })}
        >
          {label}
          {detail && <small>{detail}</small>}
        </button>
      ));
    }
    if (myTurn && park.phase === 'pairing') {
      return park.seats
        .filter((seat) => seat.pairing && !seat.partner && !seat.left && seat.id !== me.id)
        .map((seat) => (
          <button
            key={seat.id}
            type="button"
            className="garden-action garden-choice"
            aria-pressed={me.proposal === seat.id}
            disabled={busy}
            onClick={() => void send({ action: 'propose', target: seat.id })}
          >
            <span className="garden-choice-label">
              <span className="garden-name">{seat.name}</span>
              <span>{seat.asksMe ? '의 제안 받기' : '에게 제안'}</span>
            </span>
            <small>
              {`${String(seat.tile)}번 타일${me.proposal === seat.id ? ' · 내가 제안함' : seat.asksMe ? ' · 나에게 제안함' : ''}`}
            </small>
          </button>
        ));
    }
    if (myTurn && park.phase === 'share' && park.share) {
      const points = park.share.points;
      if (park.share.proposer === me.id) {
        const offered = share ?? Math.ceil(points / 2);
        return (
          <>
            <select
              className="garden-share-select"
              aria-label="상대에게 나눠 줄 점수"
              value={offered}
              onChange={(event) => {
                setShare(Number(event.target.value));
              }}
            >
              {Array.from({ length: points + 1 }, (_, i) => (
                <option key={i} value={i}>
                  {`상대 ${String(i)}점 · 나 ${String(points - i)}점`}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="garden-action garden-confirm"
              disabled={busy}
              onClick={() => void send({ action: 'share-offer', points: offered })}
            >
              배분 제안
            </button>
          </>
        );
      }
      return (
        <>
          <button
            type="button"
            className="garden-action garden-confirm"
            disabled={busy}
            onClick={() => void send({ action: 'share-accept' })}
          >
            {`제안 수락 · 내 몫 ${String(park.share.offer ?? Math.ceil(points / 2))}점`}
          </button>
          <button
            type="button"
            className="garden-action"
            disabled={busy}
            onClick={() => void send({ action: 'share-even' })}
          >
            가능한 한 반씩 나누기
          </button>
        </>
      );
    }
    if (boardTurn) {
      const featureName = park.featureName ?? '';
      return (
        <>
          <button
            type="button"
            className={
              holding ? 'garden-tile-choice garden-lift is-held' : 'garden-tile-choice garden-lift'
            }
            title="판으로 끌어서 놓기"
            aria-label={placing ? `${String(me.tile)}번 타일 들기` : `${featureName} 들기`}
            onClick={() => {
              canvas.current?.focus({ preventScroll: true });
              setSelected(
                (value) =>
                  value ?? { x: Math.floor(PARK_WIDTH / 2), y: Math.floor(PARK_HEIGHT / 2) },
              );
            }}
            {...pointer}
          >
            {placing && me.tile ? (
              <TileModel value={me.tile} rotation={rotation} trim={trim} />
            ) : (
              featureName
            )}
          </button>
          {placing && (
            <button
              type="button"
              className="garden-action"
              aria-label={`90도 돌리기 · 현재 ${String(rotation * 90)}도`}
              onClick={rotate}
            >
              ↻ 90° 회전
            </button>
          )}
          <button
            type="button"
            className="garden-action garden-confirm"
            disabled={!selected || !preview?.valid || busy || holding}
            onClick={() => {
              commit();
            }}
          >
            {placing ? '여기에 놓기' : `${featureName} 놓기`}
          </button>
          {placing && (
            <button
              type="button"
              className="garden-action"
              onClick={() => {
                if (passArmed) void send({ action: 'pass' });
                else setPassArmed(true);
              }}
            >
              {passArmed
                ? me.stance === 'attack'
                  ? '−4점으로 넘기기'
                  : '0점으로 넘기기'
                : '배치 포기'}
            </button>
          )}
          {placing && me.stance === 'defend' && (
            <div className="garden-cut-panel">
              <p>잔디 자르기 · 최대 두 칸</p>
              <div
                className="garden-cut-grid"
                aria-label="잔디 자르기 · 최대 두 칸"
                style={
                  { '--cols': Math.max(...cutCells.map((cell) => cell.x)) + 1 } as CSSProperties
                }
              >
                {cutCells.map(({ x, y, mark, index }) =>
                  mark === '@' ? (
                    <span
                      key={index}
                      className="garden-cut-fixed"
                      style={{ gridColumn: x + 1, gridRow: y + 1 }}
                    >
                      {String(me.tile)}
                    </span>
                  ) : (
                    <button
                      key={index}
                      type="button"
                      className="garden-cut-cell"
                      aria-label={`타일 ${String(y + 1)}행 ${String(x + 1)}열 자르기`}
                      aria-pressed={trim.includes(index)}
                      disabled={trim.length === 2 && !trim.includes(index)}
                      style={{ gridColumn: x + 1, gridRow: y + 1 }}
                      onClick={() => {
                        setTrim((now) =>
                          now.includes(index)
                            ? now.filter((entry) => entry !== index)
                            : now.length < 2
                              ? [...now, index]
                              : now,
                        );
                      }}
                    >
                      {mark === 'o' ? '○' : ''}
                    </button>
                  ),
                )}
              </div>
            </div>
          )}
        </>
      );
    }
    return null;
  };

  const brief = me?.informed && (choosing || group);
  const info = (
    <div className="match-info">
      <details className="garden-rules">
        <summary>플레이 방법</summary>
        {RULES.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </details>
      {brief && (
        <details className="garden-rules">
          <summary>미리 본 선택 6·7·8</summary>
          {Object.values(choices).flatMap(({ number, options }) =>
            options.map(({ label, detail }) => (
              <p
                key={`${String(number)}${label}`}
              >{`선택 ${String(number)} · ${label} · ${detail}`}</p>
            )),
          )}
        </details>
      )}
      <h3>공원 점수</h3>
      <ul className="match-results" id="garden-scores">
        {scoreRows(park).map(({ seat, score }) => (
          <li key={seat.id}>
            <span
              className="garden-seat-dot"
              style={{ backgroundColor: GARDEN_COLORS[seat.color] ?? '#9acc61' }}
            />
            <span>{seat.name + (seat.id === selfId ? ' (나)' : seat.bot ? ' (봇)' : '')}</span>
            <span className="subtle">{`${String(score)}점`}</span>
          </li>
        ))}
      </ul>
    </div>
  );

  const rows = park.order.flatMap((id, index) => {
    const seat = park.seats.find((entry) => entry.id === id);
    return seat ? [{ seat, ...orderRow(park, seat, index, selfId) }] : [];
  });

  // Only the name in the turn line may be cut short.
  const turn = turnLine(park, me);
  const active = park.seats.find((seat) => seat.id === park.activeId);
  const named =
    !myTurn && !group && park.phase !== 'finished' && active && turn.startsWith(active.name)
      ? active.name
      : '';

  const tableNode = (
    <section className="match-panel garden-panel" ref={table}>
      <div className="garden-table">
        <div className="garden-bar">
          <p className="garden-turn" aria-live="polite">
            {named ? (
              <>
                <span className="garden-name">{named}</span>
                <span className="garden-turn-tail">{turn.slice(named.length)}</span>
              </>
            ) : (
              turn
            )}
          </p>
          <button
            type="button"
            className="garden-action garden-angle"
            aria-pressed={straight}
            hidden={!renderer?.toggleAngle}
            onClick={() => {
              if (renderer?.toggleAngle) setStraight(renderer.toggleAngle());
            }}
          >
            {straight ? '입체로 보기' : '위에서 보기'}
          </button>
        </div>
        <ol
          className="garden-order"
          aria-label="차례 순서"
          ref={order}
          {...(rows.length <= 6 ? { 'data-few': '' } : {})}
        >
          {rows.map(({ seat, now, position, name, state }) => (
            <li
              key={seat.id}
              className={now ? 'is-current' : ''}
              {...(now ? { 'aria-current': 'step' } : {})}
            >
              <span className="garden-position">{position}</span>
              <span
                className="garden-seat-dot"
                style={{ backgroundColor: GARDEN_COLORS[seat.color] ?? '#9acc61' }}
              />
              <strong className="garden-name">{seat.name}</strong>
              {name !== seat.name && (
                <span className="garden-mark">{name.slice(seat.name.length).trim()}</span>
              )}
              <span className="garden-order-result">{state}</span>
            </li>
          ))}
        </ol>
        <div className="garden-stage">
          <canvas
            key={kind}
            ref={canvas}
            className={boardTurn ? 'garden-canvas can-place' : 'garden-canvas'}
            data-renderer={renderer ? kind : undefined}
            tabIndex={0}
            aria-label={CANVAS_LABEL}
            aria-describedby="garden-preview-status"
            {...pointer}
          />
        </div>
        <div className="garden-tray match-dock" {...(myTurn && placing ? { 'data-hint': '' } : {})}>
          <div className="garden-tray-heading">
            <h3>{text.title}</h3>
            <p>{text.info}</p>
          </div>
          <div className={choosing ? 'garden-tiles' : 'garden-placement-tools'}>{tools()}</div>
        </div>
        <p
          className={shown.invalid ? 'garden-preview-status invalid' : 'garden-preview-status'}
          id="garden-preview-status"
          role="status"
        >
          {shown.status}
        </p>
      </div>
    </section>
  );

  return <>{children({ table: tableNode, info })}</>;
}
