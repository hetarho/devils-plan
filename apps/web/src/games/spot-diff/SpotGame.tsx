import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { spotLayerScene } from '@archive/engine';
import {
  aspectOf,
  controlOf,
  counterText,
  drawList,
  moveCursor,
  NOTICE_FULL,
  placeOnBoard,
  pressAt,
  toFraction,
} from './spot-model.ts';
import type { Fraction, Size, SpotAction, SpotView } from './spot-model.ts';
import './spot.css';
import './spot-motion.css';

// Spot the Difference in the play shell (T237, T316, GAMES-10, DESIGN-7, DESIGN-11): the dealt layered scene composited
// from its atlas into one canvas, the background and then its things front to back, the seat's X marks over it, and at the review the changed places circled with each X as a
// hit or a miss. The board is sized once from the shown part's aspect and keeps that size through the look, the blank,
// the marking and the review; the status lines and the row of the counter and the action button are fixed too. The shell
// draws the frame, the clock and the game information; this gives it the table and the rules.

export interface SpotParts {
  table: ReactNode;
  /** The rules and the standings: consulted, so they belong to the game information. */
  info: ReactNode;
}

/** Sends one action for the turn the picture was drawn for; the server refuses it privately when it is late (PLAY-8). */
export type OnSpotPlay = (turn: string, action: SpotAction) => unknown;

const CENTRE: Fraction = { fx: 0.5, fy: 0.5 };

/** The atlas of a scene, loaded once per image path. */
function useAtlas(src: string): HTMLImageElement | undefined {
  const [atlas, setAtlas] = useState<{ src: string; image: HTMLImageElement } | undefined>(
    undefined,
  );
  useEffect(() => {
    const image = new Image();
    let live = true;
    image.onload = () => {
      if (live) setAtlas({ src, image });
    };
    image.src = src;
    return () => {
      live = false;
    };
  }, [src]);
  return atlas?.src === src ? atlas.image : undefined;
}

export function SpotGame({
  spot: game,
  onPlay,
  children,
}: {
  spot: SpotView;
  onPlay: OnSpotPlay;
  children: (parts: SpotParts) => ReactNode;
}) {
  const { spot } = game;
  const board = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const atlas = useAtlas(spot.image);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [cursor, setCursor] = useState<Fraction>(CENTRE);
  const [focused, setFocused] = useState(false);
  const [notice, setNotice] = useState('');

  const control = controlOf(game);
  const marking = game.phase === 'mark' && control?.type === 'lock';
  const reveal = game.phase === 'review' || game.phase === 'finished';
  const blank = spot.states === null;

  // The board's drawn size, to size the canvas and to read a tap in pixels.
  useEffect(() => {
    const node = board.current;
    if (!node) return;
    const measure = () => {
      setSize({ width: node.clientWidth, height: node.clientHeight });
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => {
      watch.disconnect();
    };
  }, []);

  // One canvas for the whole shown part: the background's window, then each thing in its state, lowest z first. The
  // layout comes from the scene the view names; the view carries only the states.
  const { states, window: part } = spot;
  const scene = spotLayerScene(spot.scene);
  useEffect(() => {
    const node = canvas.current;
    const context = node?.getContext('2d');
    if (!node || !context || !atlas || size.width === 0) return;
    const ratio = globalThis.devicePixelRatio || 1;
    node.width = Math.round(size.width * ratio);
    node.height = Math.round(size.height * ratio);
    context.clearRect(0, 0, node.width, node.height);
    if (!states || !scene) return;
    for (const crop of drawList(scene, part, states, node)) {
      context.drawImage(
        atlas,
        crop.sx,
        crop.sy,
        crop.sw,
        crop.sh,
        crop.dx,
        crop.dy,
        crop.dw,
        crop.dh,
      );
    }
  }, [atlas, scene, states, part, size.width, size.height]);

  // A notice belongs to the picture it was shown on.
  useEffect(() => {
    setNotice('');
  }, [game.turn]);

  const send = (action: SpotAction) => void onPlay(game.turn, action);

  const press = (at: Fraction) => {
    if (!marking) return;
    const result = pressAt(part, spot.marks, spot.limit, at, size);
    if (result.kind === 'remove') {
      setNotice('');
      send({ type: 'unmark', index: result.index });
    } else if (result.kind === 'place') {
      setNotice('');
      send({ type: 'mark', x: result.mark.x, y: result.mark.y });
    } else setNotice(NOTICE_FULL(result.limit));
  };

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    press({
      fx: (event.clientX - rect.left) / rect.width,
      fy: (event.clientY - rect.top) / rect.height,
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!marking) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      press(cursor);
      return;
    }
    const next = moveCursor(cursor, event.key);
    if (next !== cursor) {
      event.preventDefault();
      setCursor(next);
    }
  };

  const help = typeof game.help === 'string' ? game.help : '';
  const status = notice || (help ? `${game.title} · ${help}` : game.title);
  const percent = (value: number) => `${String(Math.round(value * 10000) / 100)}%`;
  const label = marking
    ? `${spot.title} 그림. 방향키로 십자선을 옮기고 Enter나 Space로 표식을 놓거나 빼요. ${counterText(spot.marks.length, spot.limit)}`
    : `${spot.title} 그림`;

  const info = (
    <div className="match-info">
      <details className="spot-rules">
        <summary>달라진 그림 찾기 규칙</summary>
        <p>{game.rules ?? ''}</p>
      </details>
      <h3>점수</h3>
      <ul className="match-results">
        {game.results.map((line, index) => (
          <li key={index}>{line}</li>
        ))}
      </ul>
    </div>
  );

  const tableNode = (
    <section className="match-panel spot-panel">
      <div className="match-head spot-head">
        <p className="spot-status" role="status">
          {status}
        </p>
      </div>
      <div className="match-table spot-table">
        <div
          ref={board}
          className={marking ? 'spot-board is-marking' : 'spot-board'}
          style={{ '--spot-ratio': String(aspectOf(part)) } as React.CSSProperties}
          role={marking ? 'application' : 'img'}
          aria-label={label}
          tabIndex={marking ? 0 : -1}
          data-phase={game.phase}
          onClick={onClick}
          onKeyDown={onKeyDown}
          onFocus={() => {
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
          }}
        >
          <canvas ref={canvas} className="spot-canvas" aria-hidden="true" />
          {blank && (
            <div className="spot-curtain" aria-hidden="true">
              <span>그림이 바뀌는 중…</span>
            </div>
          )}
          {reveal &&
            spot.places?.map((box, index) => {
              const at = placeOnBoard(part, box);
              return (
                <span
                  key={index}
                  className="spot-place"
                  aria-hidden="true"
                  style={{
                    left: percent(at.left + at.width / 2),
                    top: percent(at.top + at.height / 2),
                    width: percent(at.width),
                    height: percent(at.height),
                  }}
                />
              );
            })}
          {!blank &&
            spot.marks.map((mark, index) => {
              const at = toFraction(part, mark);
              const hit = reveal ? spot.hits?.[index] : undefined;
              const state = hit === undefined ? 'open' : hit ? 'hit' : 'miss';
              return (
                <span
                  key={`${String(mark.x)}-${String(mark.y)}-${String(index)}`}
                  className="spot-x"
                  data-state={state}
                  style={{ left: percent(at.fx), top: percent(at.fy) }}
                  role="img"
                  aria-label={
                    hit === undefined
                      ? `표식 ${String(index + 1)}`
                      : `표식 ${String(index + 1)} ${hit ? '맞음' : '빗나감'}`
                  }
                >
                  {hit === undefined ? '✕' : hit ? '✓' : '✕'}
                </span>
              );
            })}
          {marking && focused && (
            <span
              className="spot-cursor"
              aria-hidden="true"
              style={{ left: percent(cursor.fx), top: percent(cursor.fy) }}
            />
          )}
        </div>
      </div>
      <div className="match-dock spot-dock">
        <p className="spot-counter" aria-live="polite">
          <span className="spot-counter-x">{counterText(spot.marks.length, spot.limit)}</span>
          <span className="spot-changes">{`바뀐 곳 ${String(spot.changes)}곳`}</span>
        </p>
        {control && (
          <button
            type="button"
            className="spot-button"
            onClick={() => {
              send({ type: control.type } as SpotAction);
            }}
          >
            {control.label}
          </button>
        )}
      </div>
    </section>
  );

  return <>{children({ table: tableNode, info })}</>;
}
