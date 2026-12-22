import { animate } from 'motion';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { burst, sound } from '../../ui/effects.ts';
import { arrive, carry, drop, gap, still, travel } from '../../ui/motion.ts';
import type { Carry } from '../../ui/motion.ts';
import {
  CLASSIC_RULES,
  RECAP_MS,
  RULES,
  areasRecord,
  breakAction,
  breakSide,
  breakable,
  canBreak,
  changes,
  classicMoves,
  corner,
  edgePlace,
  isClassic,
  isClosed,
  kindName,
  label,
  mover,
  press,
  recapRows,
  resultRows,
  rosterFlow,
  seatTags,
  skippedNote,
  territories,
  turnKey,
  turnLine,
} from './wall-model.ts';
import type { Kind, Move, ScoreRow, Shown, WallAction, WallView } from './wall-model.ts';

// Wall Go in the play shell (T170, GAMES-14, DESIGN-9): the seven-by-seven board kept at one size and place, the
// seat tags and my move under it. The shell draws the frame, the clock and the game information; this gives it
// the table and the records, with the legacy class names so the ported CSS applies (public/wall-view.js). Every
// control sends the action the legacy control sent.

export interface WallParts {
  table: ReactNode;
  /** The areas of a settled round and the rules: consulted, so they belong to the game information. */
  info: ReactNode;
}

/** Sends one action for the turn the board was drawn for; the server refuses it privately when it is late (PLAY-8). */
export type OnWallPlay = (turn: string, action: WallAction) => unknown;

/** How long a press waits for its answer before the board takes another. */
const WAITING_MS = 700;
/** How long a pawn let go on its square waits for the new board before it goes home. */
const HOME_MS = 1500;
const DRAG_PX = 5;

/** The board as drawn, with the board before it when it is the same round (for what changed). */
interface Board {
  view: Shown;
  before?: Shown;
}

const rail = (edge: string, size: number): CSSProperties => {
  const { left, top } = edgePlace(edge, size);
  return { left: `${String(left)}%`, top: `${String(top)}%` };
};

function Score({ row }: { row: ScoreRow }) {
  return (
    <span className="wall-score">
      <b>{row.rank}위</b>
      <i className={`wall-color-${String(row.color)}`} />
      <span className="wall-score-name">{row.name}</span>
      {row.area && <span className="wall-score-area">{row.area}</span>}
      {row.top && <span className="wall-score-top">{row.top}</span>}
      <strong>{row.outcome}</strong>
    </span>
  );
}

interface Held {
  cell: number;
  x: number;
  y: number;
  hold: Carry;
  pawn: HTMLElement;
}

export function WallGame({
  wall,
  selfId,
  aiLabels,
  onPlay,
  children,
}: {
  wall: WallView;
  selfId: string;
  aiLabels?: ReadonlyMap<string, string>;
  onPlay: OnWallPlay;
  children: (parts: WallParts) => ReactNode;
}) {
  const [board, setBoard] = useState<Board>({ view: wall });
  const [selected, setSelected] = useState<number>();
  const [choices, setChoices] = useState<Move[]>();
  const [kind, setKind] = useState<Kind | undefined>(wall.setupKinds[0]);
  const [lifted, setLifted] = useState<number>();
  // Season 2 (T296): the break is a choice of its own. `breaking` shows the walls beside my pawns, `broken` is the one chosen.
  const [breaking, setBreaking] = useState(false);
  const [broken, setBroken] = useState<string>();
  const [rubble, setRubble] = useState<{ id: number; edge: string }[]>([]);

  const grid = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const sending = useRef(false);
  const sendTimer = useRef<number | undefined>(undefined);
  const drag = useRef<Held | undefined>(undefined);
  const letGo = useRef<{ cell: number; box: DOMRect; hold: Carry; timer: number } | undefined>(
    undefined,
  );
  const recap = useRef<{ timer: number; waiting: WallView } | undefined>(undefined);
  const drawn = useRef<WallView | undefined>(undefined);
  const rubbleId = useRef(0);

  const view = board.view;
  const myTurn = view.activeId === selfId;
  const closed = isClosed(view);

  // The newest board: drawn at once, except while the first round's areas are on show (they hold it back).
  useEffect(() => {
    const previous = drawn.current;
    drawn.current = wall;
    if (!previous) return;
    if (recap.current) {
      recap.current.waiting = wall;
      return;
    }
    if (
      previous.turn === wall.turn &&
      JSON.stringify(previous.pieces) === JSON.stringify(wall.pieces)
    )
      return;
    const reset = (next: WallView) => {
      setSelected(undefined);
      setChoices(undefined);
      setKind(next.setupKinds[0]);
      setLifted(undefined);
      setBreaking(false);
      setBroken(undefined);
      sending.current = false;
    };
    // The first round's last wall is never on screen otherwise: the board is laid out again for the one-on-one at once.
    if (previous.round === 1 && wall.round === 2 && wall.closing) {
      reset(wall);
      setBoard((current) => ({
        view: {
          ...current.view,
          ...wall.closing,
          phase: 'recap',
          activeId: null,
          moves: [],
          borders: [],
          skipped: [],
          standings: wall.standings,
          ...(wall.survivor ? { survivor: wall.survivor } : {}),
        },
        before: current.view,
      }));
      recap.current = {
        waiting: wall,
        timer: window.setTimeout(() => {
          const next = recap.current?.waiting ?? wall;
          recap.current = undefined;
          setBoard({ view: next });
        }, RECAP_MS),
      };
      return;
    }
    reset(wall);
    setBoard((current) => ({
      view: wall,
      ...(current.view.round === wall.round ? { before: current.view } : {}),
    }));
  }, [wall]);

  useEffect(
    () => () => {
      if (recap.current) window.clearTimeout(recap.current.timer);
      window.clearTimeout(sendTimer.current);
      if (letGo.current) window.clearTimeout(letGo.current.timer);
    },
    [],
  );

  // Plays what changed since the last drawing: a pawn sliding or dropping in, walls rising and breaking.
  useLayoutEffect(() => {
    const node = grid.current;
    const held = letGo.current;
    letGo.current = undefined;
    if (held) window.clearTimeout(held.timer);
    const { before } = board;
    if (!before) {
      if (frame.current && !still()) {
        animate(frame.current, { opacity: [0.35, 1] }, { duration: 0.26, ease: 'easeOut' });
      }
      return;
    }
    if (!node) return;
    const delta = changes(before, view);
    const pawn = (cell: number) => node.children[cell]?.firstElementChild;
    let cue: 'place' | 'drum' | undefined;
    const moved = mover(delta);
    if (moved) {
      const square = node.children[moved.to];
      const target = pawn(moved.to);
      if (square && target) {
        const box = square.getBoundingClientRect();
        const slide =
          held?.cell === moved.to
            ? arrive(target, held.box, { scale: 1.16, duration: 190 })
            : travel(
                target,
                [moved.from, ...corner(view, moved.from, moved.to)].map((cell) => {
                  const from = node.children[cell]?.getBoundingClientRect();
                  return from ? gap(from, box) : { x: 0, y: 0 };
                }),
              );
        if (slide) {
          square.classList.add('wall-lifted');
          slide.finished.then(
            () => {
              square.classList.remove('wall-lifted');
            },
            () => undefined,
          );
        }
      }
      cue = 'place';
    } else {
      for (const [index, piece] of delta.come.entries()) {
        const target = pawn(piece.cell);
        if (target) drop(target, { delay: index * 90 });
      }
      if (delta.come.length) cue = 'place';
    }
    if (delta.built.length) cue = 'place';
    if (delta.broken.length) {
      const box = node.getBoundingClientRect();
      for (const edge of delta.broken) {
        const place = edgePlace(edge, view.size);
        burst(
          {
            x: box.left + (box.width * place.left) / 100,
            y: box.top + (box.height * place.top) / 100,
          },
          'tap',
        );
      }
      setRubble((current) => [
        ...current,
        ...delta.broken.map((edge) => ({ id: (rubbleId.current += 1), edge })),
      ]);
      cue = 'drum';
    }
    if (cue) sound(cue);
  }, [board, view]);

  const classic = isClassic(view);
  // The moves a press may play: on the season 2 rules those without a break, or with the chosen wall broken.
  const playMoves = classic ? classicMoves(view.moves, broken) : view.moves;
  const myPawns = new Set(
    view.pieces.filter((piece) => piece.id === selfId).map((piece) => piece.cell),
  );

  const send = (action: WallAction) => {
    if (sending.current || !myTurn) return false;
    sending.current = true;
    window.clearTimeout(sendTimer.current);
    sendTimer.current = window.setTimeout(() => {
      sending.current = false;
    }, WAITING_MS);
    onPlay(turnKey(wall), action);
    return true;
  };

  // Answers true when the press made a move.
  const clickCell = (cell: number) => {
    if (!myTurn || sending.current) return false;
    const result = press({ ...view, moves: playMoves }, selfId, selected, cell, kind);
    if (result.kind === 'select') {
      setSelected(result.cell);
      setChoices(undefined);
    } else if (result.kind === 'choose') {
      setChoices(result.options);
    } else if (result.kind === 'send') {
      return send(
        result.action.action === 'move' && broken
          ? { ...result.action, break: broken }
          : result.action,
      );
    }
    return false;
  };

  const settle = (held: Held) => {
    held.hold.release();
    setLifted(undefined);
  };

  const start = (event: ReactPointerEvent<HTMLDivElement>) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-wall-cell]');
    if (!button || !myTurn || view.phase !== 'move' || event.button !== 0 || sending.current)
      return;
    const cell = Number(button.dataset.wallCell);
    const pawn = button.firstElementChild as HTMLElement | null;
    if (!myPawns.has(cell) || !pawn) return;
    setLifted(cell);
    drag.current = { cell, x: event.clientX, y: event.clientY, hold: carry(pawn, event), pawn };
    setSelected(cell);
    setChoices(undefined);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const end = (event: ReactPointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    if (!held) return;
    drag.current = undefined;
    const dragged = Math.hypot(event.clientX - held.x, event.clientY - held.y) >= DRAG_PX;
    const target = dragged
      ? document
          .elementFromPoint(event.clientX, event.clientY)
          ?.closest<HTMLElement>('[data-wall-cell]')
      : null;
    const to = target ? Number(target.dataset.wallCell) : undefined;
    if (to === undefined || to === held.cell || !clickCell(to)) {
      settle(held);
      return;
    }
    // The pawn stays where it was let go until the board is drawn again with the move made.
    held.hold.release(true);
    setLifted(undefined);
    letGo.current = {
      cell: to,
      box: held.pawn.getBoundingClientRect(),
      hold: held.hold,
      timer: window.setTimeout(() => {
        letGo.current = undefined;
        held.hold.release();
      }, HOME_MS),
    };
  };

  const routes = playMoves.filter((move) => move.from === selected);
  const possible = new Set(routes.map((move) => move.to));
  const open = new Set(routes.filter((move) => !move.break).map((move) => move.to));
  const lands = closed ? territories(view) : [];
  const spreading = closed && Boolean(board.before) && board.before?.phase !== view.phase;
  const landOf = new Map(
    lands.flatMap((land) => [...land.far].map(([cell, steps]) => [cell, { land, steps }] as const)),
  );
  const pieces = new Map(view.pieces.map((piece) => [piece.cell, piece]));
  const nameOf = (id: string) => view.seats.find((seat) => seat.id === id)?.name ?? '';
  const built = new Set(board.before ? changes(board.before, view).built : []);
  const line = turnLine(view, selfId);
  const tags = seatTags(view, selfId, aiLabels);
  const me = view.seats.find((seat) => seat.id === selfId);
  const goal = choices?.[0]?.to;

  const tray = (): ReactNode => {
    if (view.phase === 'finished') {
      return resultRows(view).map((row) => <Score key={row.id} row={row} />);
    }
    if (view.phase === 'recap') {
      return recapRows(view).map((row) => <Score key={row.id} row={row} />);
    }
    const lines: ReactNode[] = [];
    const skipped = skippedNote(view);
    if (skipped) {
      lines.push(
        <p key="skip" className="wall-note wall-skip">
          {skipped}
        </p>,
      );
    }
    if (view.survivor === selfId) {
      lines.push(<p key="say">1라운드에서 생존을 확정했어요. 남은 두 사람의 1대1을 지켜보세요.</p>);
    } else if (!myTurn) {
      lines.push(<p key="say">공유 판에서 상대의 행동을 볼 수 있어요.</p>);
    } else if (view.phase === 'setup') {
      if (view.setupKinds.length < 2) {
        lines.push(
          <p key="say">
            {classic
              ? '말을 놓을 빈칸을 누르세요.'
              : view.duel
                ? '둥근 말 두 개는 정해진 칸에서 시작해요. 네모 말을 놓을 빈칸을 누르세요.'
                : `남은 ${kindName(view.setupKinds[0] ?? 'square')}을 놓을 빈칸을 누르세요.`}
          </p>,
        );
      } else {
        lines.push(
          <p key="say">
            먼저 놓을 말을 고르고 빈칸을 누르세요. 남은 말은 반대 순서로 돌아올 때 놓아요.
          </p>,
        );
        for (const option of view.setupKinds) {
          lines.push(
            <button
              key={option}
              type="button"
              className="frame secondary wall-kind"
              aria-pressed={kind === option}
              onClick={() => {
                setKind(option);
              }}
            >
              <span
                className={`wall-kind-pawn wall-color-${String(me?.color ?? 0)} ${option}`}
                aria-hidden="true"
              />
              {kindName(option)}
            </button>,
          );
        }
      }
    } else if (view.phase === 'wall') {
      lines.push(
        <p key="say">
          방금 옮긴 말 옆에 표시된 변을 눌러 벽을 세우세요. 시간이 지나면 아무 변에나 세워져요.
        </p>,
      );
    } else if (classic) {
      lines.push(
        <p key="say">
          {broken
            ? '벽을 골랐어요. 이제 말을 옮길 칸을 누르세요.'
            : breaking
              ? '판에서 깜빡이는 벽 하나를 눌러 깰 벽을 고르세요.'
              : '말을 고른 뒤 0~2칸 떨어진 칸을 누르세요. 제자리도 돼요.'}
        </p>,
      );
      if (
        selected !== undefined &&
        playMoves.some((m) => m.from === selected && m.to === selected)
      ) {
        lines.push(
          <button
            key="stay"
            type="button"
            className="frame secondary wall-stay"
            onClick={() => {
              send({
                action: 'move',
                from: selected,
                to: selected,
                ...(broken ? { break: broken } : {}),
              });
            }}
          >
            제자리에서 벽 세우기
          </button>,
        );
      }
      if (canBreak(view, selfId) && breakable(view.moves).length) {
        lines.push(
          <button
            key="break"
            type="button"
            className="frame secondary wall-kind"
            aria-pressed={breaking || broken !== undefined}
            onClick={() => {
              setBreaking(!(breaking || broken !== undefined));
              setBroken(undefined);
            }}
          >
            벽 깨기 1회
          </button>,
        );
      }
    } else if (choices?.length) {
      lines.push(
        <p key="say">
          판에서 붉게 깜빡이는 벽을 누르면 그 벽을 부수고 이동해요. 벽 부수기는 이번 라운드에 한
          번만 쓸 수 있어요.
        </p>,
      );
    } else {
      lines.push(
        <p key="say">
          내 말을 끌거나, 말을 고른 뒤 이동할 칸을 누르세요.
          {me?.breaker ? ' 붉은 칸은 벽 하나를 부숴야 갈 수 있어요.' : ''}
        </p>,
      );
    }
    return lines;
  };

  const record = areasRecord(view);
  const table = (
    <div className={`wall-table${view.phase === 'finished' ? ' wall-over' : ''}`}>
      <p className="gomoku-message wall-turn" role="status">
        <span className="wall-stage">{line.stage}</span>
        {line.step !== undefined && (
          <>
            ·<span className="wall-step">{line.step}</span>·
            {line.mine ? (
              <strong className="wall-whose">내 차례</strong>
            ) : (
              <>
                <span className="wall-who">{line.who}</span>
                <span> 차례</span>
              </>
            )}
          </>
        )}
      </p>
      <div
        className={[
          'wall-roster',
          rosterFlow(view),
          tags.length > 3 ? 'wall-four' : '',
          tags.some((seat) => aiLabels?.has(seat.id)) ? 'wall-ai' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {tags.map((seat) => (
          <span
            key={seat.id}
            className={`wall-seat${seat.active ? ' active' : ''}${seat.then ? ' wall-then' : ''}`}
          >
            <i className={`wall-color-${String(seat.color)}`}>
              {seat.place === undefined ? '' : String(seat.place + 1)}
            </i>
            <b>{seat.name}</b>
            <em className={aiLabels?.has(seat.id) ? 'wall-label' : undefined}>{seat.tag}</em>
            <small className={seat.breaking ? 'wall-breaker' : ''}>{seat.note}</small>
          </span>
        ))}
      </div>
      <div className="board-fit">
        <div className="wall-frame" ref={frame}>
          <div
            className={`wall-grid${myTurn && view.phase === 'move' ? ' can-move' : ''}${closed ? ' wall-closed' : ''}`}
            aria-label="벽바둑 판"
            ref={grid}
            onPointerDown={start}
            onPointerMove={(event) => {
              drag.current?.hold.move(event);
            }}
            onPointerUp={end}
            onPointerCancel={() => {
              if (drag.current) settle(drag.current);
              drag.current = undefined;
            }}
          >
            {Array.from({ length: view.size ** 2 }, (_, cell) => {
              const piece = pieces.get(cell);
              const owned = landOf.get(cell);
              const classes = ['wall-cell'];
              if (piece?.id === selfId && myTurn && view.phase === 'move')
                classes.push('own-piece');
              if (cell === selected) classes.push('selected');
              if (possible.has(cell)) classes.push('reachable');
              if (possible.has(cell) && !open.has(cell)) classes.push('breaking');
              if (cell === goal) classes.push('wall-goal');
              if (cell === lifted) classes.push('wall-lifted');
              if (owned) {
                classes.push('wall-land', `wall-color-${String(owned.land.color)}`);
                if (spreading) classes.push('wall-claimed');
              }
              return (
                <button
                  key={cell}
                  type="button"
                  className={classes.join(' ')}
                  data-wall-cell={cell}
                  style={
                    owned && spreading ? ({ '--wave': owned.steps } as CSSProperties) : undefined
                  }
                  disabled={!myTurn || !['move', 'setup'].includes(view.phase)}
                  aria-label={
                    label(cell, view.size) +
                    (piece ? ` · ${nameOf(piece.id)} ${kindName(piece.kind)}` : '')
                  }
                  onClick={() => {
                    clickCell(cell);
                  }}
                >
                  {piece && (
                    <span className={`wall-pawn wall-color-${String(piece.color)} ${piece.kind}`} />
                  )}
                </button>
              );
            })}
          </div>
          <div className="wall-layer">
            {view.walls.map((edge) => (
              <span
                key={edge}
                className={`wall-edge${edgePlace(edge, view.size).vertical ? ' vertical' : ''}${built.has(edge) ? ' wall-built' : ''}`}
                data-edge={edge}
                style={rail(edge, view.size)}
              />
            ))}
            {view.borders.map((link) => (
              <button
                key={link.edge}
                type="button"
                className={`wall-edge wall-target${edgePlace(link.edge, view.size).vertical ? ' vertical' : ''}`}
                style={rail(link.edge, view.size)}
                aria-label={`${label(link.from, view.size)} · ${label(link.to, view.size)} 사이 벽 세우기`}
                onClick={() => {
                  send({ action: 'wall', edge: link.edge });
                }}
              />
            ))}
            {breaking &&
              !broken &&
              breakable(view.moves).map((edge) => (
                <button
                  key={`break/${edge}`}
                  type="button"
                  className={`wall-edge wall-break wall-away-after${edgePlace(edge, view.size).vertical ? ' vertical' : ''}`}
                  style={rail(edge, view.size)}
                  aria-label={`${edge
                    .split(':')
                    .map((cell) => label(Number(cell), view.size))
                    .join(' · ')} 사이 벽 깨기`}
                  onClick={() => {
                    setBroken(edge);
                    setBreaking(false);
                    setSelected(undefined);
                  }}
                />
              ))}
            {choices?.map((move) => {
              const edge = move.break ?? '';
              const cells = edge.split(':').map((cell) => label(Number(cell), view.size));
              return (
                <button
                  key={`${edge}/${String(move.to)}`}
                  type="button"
                  className={`wall-edge wall-break ${breakSide(move, view.size)}${edgePlace(edge, view.size).vertical ? ' vertical' : ''}`}
                  style={rail(edge, view.size)}
                  aria-label={`${cells.join(' · ')} 사이 벽 부수고 이동`}
                  onClick={() => {
                    send(breakAction(move));
                  }}
                />
              );
            })}
            {rubble.map((piece) => (
              <span
                key={piece.id}
                className={`wall-edge wall-broken${edgePlace(piece.edge, view.size).vertical ? ' vertical' : ''}`}
                style={rail(piece.edge, view.size)}
                onAnimationEnd={() => {
                  setRubble((current) => current.filter((entry) => entry.id !== piece.id));
                }}
              />
            ))}
          </div>
        </div>
      </div>
      <div className="wall-tray">{tray()}</div>
    </div>
  );

  const info = (
    <div className="match-info">
      <p className="wall-note" hidden={!record}>
        {record}
      </p>
      <details className="wall-rules">
        <summary>규칙 보기</summary>
        {(classic ? CLASSIC_RULES : RULES).map((rule) => (
          <p key={rule}>{rule}</p>
        ))}
      </details>
    </div>
  );
  return <>{children({ table, info })}</>;
}
