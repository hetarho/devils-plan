import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { useThemeImageAssets } from '../../themes/preference.ts';
import {
  HINT_PICK,
  INSTRUCTIONS,
  LIMITS,
  WAITING,
  benchFit,
  feedbackOf,
  handlePoint,
  keyChange,
  pieceName,
  previewPose,
} from './symmetric-model.ts';
import type {
  Bench,
  BenchPiece,
  Placed,
  Pose,
  SymmetricAction,
  SymmetricView,
} from './symmetric-model.ts';
import './symmetric.css';
import './symmetric-press.css';

// Symmetry Puzzle in the play shell (T174, GAMES-19, DESIGN-7, DESIGN-8): one free bench of flat cut tiles, the colour
// tabs, the turn controls and the buzzer in the dock. The shell draws the frame, the clock and the game information;
// this gives it the bench and the rules, with the legacy class names so the ported CSS applies
// (public/symmetry-view.js). Every control sends the action the legacy control sent. The bench is the seat's own: it
// shows nothing that tells a symmetric shape from another.

export interface SymmetricParts {
  table: ReactNode;
  /** The rules and the finish order of the race: consulted, so they belong to the game information. */
  info: ReactNode;
}

/** Sends one action for the turn the bench was drawn for; the server refuses it privately when it is late (PLAY-8). */
export type OnSymmetricPlay = (turn: string, action: SymmetricAction) => unknown;

interface Drag {
  pointerId: number;
  origin: BenchPiece;
  start: { x: number; y: number };
  rotating: boolean;
  moved: boolean;
  samples: { clientX: number; clientY: number; shiftKey: boolean }[];
  frame: number | undefined;
}
/** A held pose with the piece and colour it belongs to, kept while its move is on its way. */
interface Pending extends Pose {
  set: number;
  piece: number;
}

const nodeText = (value: number) => String(Math.round(value * 100) / 100);

export function SymmetricGame({
  symmetric: game,
  onPlay,
  children,
}: {
  symmetric: SymmetricView;
  onPlay: OnSymmetricPlay;
  children: (parts: SymmetricParts) => ReactNode;
}) {
  const bench: Bench | undefined = game.bench;
  const imageAssets = useThemeImageAssets();
  const table = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const plane = useRef<SVGGElement>(null);
  const tiles = useRef<Map<number, SVGGElement>>(new Map());
  const drag = useRef<Drag | undefined>(undefined);
  const focusSoon = useRef(-1);
  const sending = useRef(false);
  const latest = useRef({ game, bench });
  latest.current = { game, bench };

  const [selected, setSelected] = useState(-1);
  const [raised, setRaised] = useState(-1);
  const [fit, setFit] = useState({ portrait: false, units: 1 });
  const { portrait } = fit;
  const [preview, setPreview] = useState<Placed | undefined>(undefined);
  const [pending, setPending] = useState<Pending | undefined>(undefined);
  const [dragging, setDragging] = useState(false);

  const set = bench?.set;
  // A colour set keeps its placements but not the selection or the piece lying on top.
  useEffect(() => {
    setSelected(-1);
    setRaised(-1);
  }, [set]);

  // The bench is drawn turned a quarter when the room is tall, so it fills a phone held upright.
  useLayoutEffect(() => {
    const node = table.current;
    if (!node) return;
    const measure = () => {
      const size = latest.current.bench;
      if (!size) return;
      const next = benchFit({ width: node.clientWidth, height: node.clientHeight }, size);
      setFit((now) => (now.portrait === next.portrait && now.units === next.units ? now : next));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => {
      watch.disconnect();
    };
  }, [bench === undefined]);

  const locked = !bench || bench.locked;
  const playable = () => {
    const now = latest.current.bench;
    return Boolean(now && !now.locked && !sending.current);
  };

  const stopDrag = useCallback(() => {
    const active = drag.current;
    if (!active) return;
    drag.current = undefined;
    if (active.frame !== undefined) cancelAnimationFrame(active.frame);
    const node = svg.current;
    if (node?.hasPointerCapture(active.pointerId)) node.releasePointerCapture(active.pointerId);
    setDragging(false);
    setPreview(undefined);
  }, []);

  // A bench locked or turned to another colour while a piece is held drops the hold.
  useEffect(() => {
    if (drag.current) stopDrag();
  }, [locked, set, stopDrag]);
  useEffect(() => stopDrag, [stopDrag]);

  const send = async (action: SymmetricAction) => {
    if (!playable() || drag.current) return;
    sending.current = true;
    if (action.type === 'pose') {
      setPending({
        set: action.set,
        piece: action.piece,
        x: action.x,
        y: action.y,
        angle: action.angle,
      });
    }
    try {
      await onPlay(latest.current.game.turn, action);
    } finally {
      sending.current = false;
      setPending(undefined);
    }
  };

  const pieces = bench?.pieces ?? [];
  const pose = (placed: Placed, piece: number) =>
    send({
      type: 'pose',
      set: bench?.set ?? 0,
      piece,
      x: placed.x,
      y: placed.y,
      angle: placed.angle,
    });
  const turn = (by: number) => {
    const piece = pieces[selected];
    if (!bench || !piece || !playable() || drag.current) return;
    void pose(previewPose(pieces, selected, { angle: piece.angle + by }, false), selected);
  };

  const toBench = (event: { clientX: number; clientY: number }) => {
    const inverse = plane.current?.getScreenCTM()?.inverse();
    if (!inverse) return undefined;
    const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
    return { x: at.x, y: at.y };
  };

  const dragPose = (active: Drag): Placed | undefined => {
    const { origin, start, rotating, samples } = active;
    const sample = samples.at(-1);
    if (!sample) return undefined;
    const at = toBench(sample);
    if (!at) return undefined;
    if (!active.moved) {
      // Detect the first meaningful movement even when the pointer returned before this frame.
      const far = (p: { x: number; y: number } | undefined) =>
        Boolean(p && Math.hypot(p.x - start.x, p.y - start.y) >= 1);
      active.moved = far(at) || samples.some((entry) => far(toBench(entry)));
    }
    active.samples = [];
    if (!active.moved) return undefined;
    const change: Partial<Pose> = rotating
      ? {
          angle:
            origin.angle +
            ((Math.atan2(at.y - origin.y, at.x - origin.x) -
              Math.atan2(start.y - origin.y, start.x - origin.x)) *
              180) /
              Math.PI,
        }
      : { x: origin.x + at.x - start.x, y: origin.y + at.y - start.y };
    return previewPose(pieces, origin.piece, change, !sample.shiftKey);
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (!playable() || drag.current || event.button !== 0) return;
    const target = event.target as Element;
    const tile = target.closest<SVGGElement>('[data-piece]');
    const rotating = Boolean(target.closest('.sym-handle'));
    if (!tile && !rotating) {
      setSelected(-1);
      return;
    }
    const inverse = plane.current?.getScreenCTM()?.inverse();
    if (!inverse) return;
    const chosen = tile ? Number(tile.dataset.piece) : selected;
    if (tile) setSelected(chosen);
    const origin = pieces[chosen];
    if (!origin) return;
    // The picked piece lies above the others and takes the keyboard focus.
    setRaised(chosen);
    const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
    drag.current = {
      pointerId: event.pointerId,
      origin,
      start: { x: at.x, y: at.y },
      rotating,
      moved: false,
      samples: [],
      frame: undefined,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    event.preventDefault();
    focusSoon.current = chosen;
  };
  useLayoutEffect(() => {
    if (focusSoon.current < 0) return;
    tiles.current.get(focusSoon.current)?.focus({ preventScroll: true });
    focusSoon.current = -1;
  });

  const drawHold = (active: Drag) => {
    const next = dragPose(active);
    if (next) setPreview(next);
  };
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const active = drag.current;
    if (active?.pointerId !== event.pointerId) return;
    active.samples.push({
      clientX: event.clientX,
      clientY: event.clientY,
      shiftKey: event.shiftKey,
    });
    if (active.frame !== undefined) return;
    active.frame = requestAnimationFrame(() => {
      active.frame = undefined;
      if (drag.current === active) drawHold(active);
    });
  };
  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    const active = drag.current;
    if (active?.pointerId !== event.pointerId) return;
    active.samples.push({
      clientX: event.clientX,
      clientY: event.clientY,
      shiftKey: event.shiftKey,
    });
    const candidate = dragPose(active);
    stopDrag();
    if (candidate) void pose(candidate, active.origin.piece);
  };
  const onPointerCancelled = (event: PointerEvent<SVGSVGElement>) => {
    if (drag.current?.pointerId === event.pointerId) stopDrag();
  };

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (drag.current) {
      if (event.key === 'Escape') {
        event.preventDefault();
        stopDrag();
      }
      return;
    }
    const tile = (event.target as Element).closest<SVGGElement>('[data-piece]');
    if (!tile || !playable()) return;
    const index = Number(tile.dataset.piece);
    const piece = pieces[index];
    if (!piece) return;
    const fine = event.shiftKey;
    const change = keyChange(event.key, piece, { fine, portrait });
    if (!change) return;
    event.preventDefault();
    setSelected(index);
    if (Object.keys(change).length) void pose(previewPose(pieces, index, change, !fine), index);
  };

  const info = (
    <div className="match-info">
      <details className="sym-rules">
        <summary>대칭 퍼즐 규칙</summary>
        <p>{`${game.rules ?? ''} ${INSTRUCTIONS}`}</p>
      </details>
      {game.boards?.[0] && (
        <>
          <h3>{game.boards[0].label}</h3>
          <ul className="match-results">
            {game.boards[0].cells.map((entry, index) => (
              <li key={index}>{`${entry.text} · ${entry.detail ?? ''}`}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );

  const message = bench ? feedbackOf(game) : WAITING;
  const chosen = pieces[selected];
  const enabled = Boolean(bench && chosen && !bench.locked);
  const view = bench ? { width: bench.width, height: bench.height } : { width: 1, height: 1 };
  // A held or just-released piece is drawn at its held pose, the rest at the pose the server holds.
  const held = (piece: BenchPiece): Pose => {
    if (preview && piece.piece === selected) return preview;
    if (pending && !preview && pending.set === bench?.set && pending.piece === piece.piece) {
      return pending;
    }
    return piece;
  };
  const order = [...pieces].sort((a, b) => Number(a.piece === raised) - Number(b.piece === raised));
  const handleAt = bench && chosen && enabled ? handlePoint(chosen, held(chosen)) : undefined;
  const mark = preview?.mark;
  const tone = bench?.sets[bench.set]?.tone;
  const setLabel = bench?.sets[bench.set]?.label ?? '';

  const tableNode = (
    <section className="match-panel sym-panel">
      <div className="match-head sym-head">
        <p className="sym-feedback" role="status">
          {message}
        </p>
      </div>
      <div className="match-table sym-table" ref={table} {...(bench ? {} : { hidden: true })}>
        <svg
          ref={svg}
          className={dragging ? 'sym-board is-dragging' : 'sym-board'}
          role="group"
          aria-label="내 조각 작업대"
          viewBox={
            portrait
              ? `0 0 ${nodeText(view.height)} ${nodeText(view.width)}`
              : `0 0 ${nodeText(view.width)} ${nodeText(view.height)}`
          }
          style={
            {
              '--bench-ratio': portrait ? view.height / view.width : view.width / view.height,
              '--sym-units': fit.units,
            } as never
          }
          {...(tone ? { 'data-tone': tone } : {})}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancelled}
          onLostPointerCapture={onPointerCancelled}
          onKeyDown={onKeyDown}
          onFocus={(event) => {
            const tile = (event.target as Element).closest<SVGGElement>('[data-piece]');
            if (tile && !drag.current) setSelected(Number(tile.dataset.piece));
          }}
        >
          <defs>
            <linearGradient id="sym-tile-finish" x2=".8" y2="1">
              <stop offset="0" stopColor="var(--light)" />
              <stop offset=".55" stopColor="var(--tile)" />
              <stop offset="1" stopColor="var(--shade)" />
            </linearGradient>
            {imageAssets && bench && (
              <pattern
                id="sym-tile-grain"
                width="1"
                height="1"
                patternContentUnits="objectBoundingBox"
              >
                <rect width="1" height="1" fill="url(#sym-tile-finish)" />
                <image
                  href="/assets/tabletop/cut-grain.webp"
                  width="1"
                  height="1"
                  preserveAspectRatio="xMidYMid slice"
                  style={{ mixBlendMode: 'overlay' }}
                />
              </pattern>
            )}
          </defs>
          <g
            className="sym-plane"
            ref={plane}
            {...(portrait ? { transform: `translate(${nodeText(view.height)} 0) rotate(90)` } : {})}
          >
            <g>
              {order.map((piece) => {
                const at = held(piece);
                return (
                  <g
                    key={piece.piece}
                    className="sym-piece"
                    role="button"
                    data-piece={piece.piece}
                    aria-label={pieceName(setLabel, piece.piece)}
                    aria-pressed={piece.piece === selected}
                    tabIndex={locked ? -1 : 0}
                    ref={(node) => {
                      if (node) tiles.current.set(piece.piece, node);
                      else tiles.current.delete(piece.piece);
                    }}
                    transform={`translate(${String(at.x)} ${String(at.y)}) rotate(${String(at.angle)})`}
                  >
                    <polygon
                      points={piece.outline.map((p) => p.join(',')).join(' ')}
                      fill={imageAssets ? 'url(#sym-tile-grain)' : 'url(#sym-tile-finish)'}
                    />
                    <text
                      textAnchor="middle"
                      dy=".35em"
                      pointerEvents="none"
                      transform={`rotate(${String(-at.angle - (portrait ? 90 : 0))})`}
                    >
                      {piece.piece + 1}
                    </text>
                  </g>
                );
              })}
            </g>
            {/* The edge or corner a held piece is about to settle against (DESIGN-8). */}
            <g className="sym-snap" pointerEvents="none">
              <line
                visibility={mark?.kind === 'edge' ? 'visible' : 'hidden'}
                x1={mark?.points[0]?.[0] ?? 0}
                y1={mark?.points[0]?.[1] ?? 0}
                x2={mark?.points[1]?.[0] ?? 0}
                y2={mark?.points[1]?.[1] ?? 0}
              />
              <circle
                r={4}
                visibility={mark?.kind === 'corner' ? 'visible' : 'hidden'}
                cx={mark?.points[0]?.[0] ?? 0}
                cy={mark?.points[0]?.[1] ?? 0}
              />
            </g>
            {chosen && handleAt && (
              <g className="sym-handle" aria-label="선택한 조각 회전 손잡이">
                <line
                  pointerEvents="none"
                  x1={held(chosen).x + (handleAt[0] - held(chosen).x) * 0.76}
                  y1={held(chosen).y + (handleAt[1] - held(chosen).y) * 0.76}
                  x2={handleAt[0]}
                  y2={handleAt[1]}
                />
                <circle r={24} cx={handleAt[0]} cy={handleAt[1]} fill="transparent" stroke="none" />
                <circle r={12} cx={handleAt[0]} cy={handleAt[1]} />
                <text
                  x={handleAt[0]}
                  y={handleAt[1]}
                  textAnchor="middle"
                  dy=".34em"
                  pointerEvents="none"
                >
                  ↻
                </text>
              </g>
            )}
          </g>
        </svg>
      </div>
      <div className="match-dock sym-dock" {...(bench ? {} : { hidden: true })}>
        <div className="sym-colors" role="group" aria-label="조각 색상">
          {bench?.sets.map(({ label, tone: color }, index) => (
            <button
              key={label}
              type="button"
              className="sym-button"
              data-tone={color}
              aria-pressed={index === bench.set}
              disabled={bench.locked}
              onClick={() => void send({ type: 'panel', set: index })}
            >
              {label}
            </button>
          ))}
        </div>
        {!locked && (
          <div className="sym-turns">
            <button
              type="button"
              className="sym-button"
              aria-label="선택한 조각 왼쪽으로 15도 회전"
              disabled={!enabled}
              onClick={() => {
                turn(-LIMITS.turnStep);
              }}
            >
              ↶
            </button>
            <span className="sym-selection">
              {chosen ? `조각 ${String(selected + 1)}` : HINT_PICK}
            </span>
            <button
              type="button"
              className="sym-button"
              aria-label="선택한 조각 오른쪽으로 15도 회전"
              disabled={!enabled}
              onClick={() => {
                turn(LIMITS.turnStep);
              }}
            >
              ↷
            </button>
          </div>
        )}
        {!locked && (
          <button
            type="button"
            className="sym-button sym-buzzer"
            onClick={() => void send({ type: 'buzz' })}
          >
            버저 누르기
          </button>
        )}
      </div>
    </section>
  );

  return <>{children({ table: tableNode, info })}</>;
}
