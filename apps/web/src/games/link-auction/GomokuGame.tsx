import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { AtlasSprite } from '../../results/AtlasSprite.tsx';
import { animateClass, sound } from '../../ui/effects.ts';
import {
  GOMOKU_FIELDS,
  GOMOKU_SIZE,
  RULES,
  arrowTo,
  bidNote,
  hints,
  isSelector,
  lastParts,
  location,
  markingNote,
  messageParts,
  placeStakes,
  placedSince,
  pointLabel,
  press,
  seatTags,
  spent,
  stakes,
  trayText,
  turnKey,
} from './gomoku-model.ts';
import type { GomokuAction, GomokuView, Marking, NotePart } from './gomoku-model.ts';

// Point Gomoku in the play shell (T171, GAMES-13, DESIGN-7): the shared 19×19 board kept at one size and place, the
// seat tags over it and my move under it. The shell draws the frame, the clock and the game information; this gives
// it the table and the rules, with the legacy class names so the ported CSS applies (public/gomoku-view.js). Every
// control sends the action the legacy control sent.

export interface GomokuParts {
  table: ReactNode;
  /** The rules: consulted, so they belong to the game information. */
  info: ReactNode;
}

/** Sends one action for the turn the board was drawn for; the server refuses it privately when it is late (PLAY-8). */
export type OnGomokuPlay = (turn: string, action: GomokuAction) => unknown;

// Frames of the boards atlas (assets/matches/boards-atlas.json) this table draws as pictures of its own.
const BOARDS_ATLAS = '/assets/matches/boards-atlas.webp';
const CHIP_STACK = 3;

/** How long a press waits for its answer before the board takes another. */
const WAITING_MS = 700;
/** How long after the game ends the finished five is brought into view. */
const FIVE_MS = 400;
/** A stone set down waits this long per stone before it lands, and its sound follows. */
const LAND_MS = 140;
const SOUND_LAG_MS = 180;

const starLines = [3, (GOMOKU_SIZE - 1) / 2, GOMOKU_SIZE - 4];
const STARS = new Set(starLines.flatMap((y) => starLines.map((x) => y * GOMOKU_SIZE + x)));

function Note({ parts }: { parts: readonly NotePart[] }) {
  return (
    <>
      {parts.map(([text, more]) =>
        more ? (
          <span key={text} className="gomoku-note-more">
            {text}
          </span>
        ) : (
          text
        ),
      )}
    </>
  );
}

/** The stage, not the page, scrolls so that the finished five stands in the middle of what it shows. */
function showFive(grid: HTMLElement | null, line: readonly number[] | undefined) {
  if (!line?.length || !grid?.isConnected) return;
  let box: HTMLElement | null = grid.parentElement;
  while (
    box &&
    box !== document.body &&
    !(
      box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY)
    )
  ) {
    box = box.parentElement;
  }
  if (!box || box === document.body) return;
  const ends = [line[0], line[line.length - 1]].map(
    (cell) => grid.children[cell ?? 0]?.getBoundingClientRect() ?? new DOMRect(),
  );
  const view = box.getBoundingClientRect();
  box.scrollTop +=
    (Math.min(...ends.map((end) => end.top)) + Math.max(...ends.map((end) => end.bottom))) / 2 -
    (view.top + view.height / 2);
}

export function GomokuGame({
  gomoku: game,
  selfId,
  onPlay,
  children,
}: {
  gomoku: GomokuView;
  selfId: string;
  onPlay: OnGomokuPlay;
  children: (parts: GomokuParts) => ReactNode;
}) {
  const [marking, setMarking] = useState<Marking>({});
  const [coins, setCoins] = useState<number[]>([1, 1, 1]);
  const [sending, setSending] = useState(false);
  // What a new turn drops: the points being marked and the chips being set.
  const [turn, setTurn] = useState(game.turn);
  if (turn !== game.turn) {
    setTurn(game.turn);
    setMarking({});
    setCoins([1, 1, 1]);
  }

  const table = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const last = useRef<HTMLParagraphElement>(null);
  const before = useRef<GomokuView | undefined>(undefined);
  const sendTimer = useRef<number | undefined>(undefined);
  const timers = useRef<number[]>([]);

  const mine = game.seats.find((seat) => seat.id === selfId);
  const selecting = isSelector(game, selfId);
  const betting = game.phase === 'bid' && mine !== undefined;
  const locked = mine?.locked ?? false;

  // Stones won in a round are set down one after another; the last round's note rises with them. The board keeps the
  // size it had during the game where the shell's end row leaves the stage too short (play.css), until the window
  // changes size; and where the stage scrolls the table, the finished five is brought into view.
  useLayoutEffect(() => {
    const previous = before.current;
    before.current = game;
    if (!previous) return;
    const placed = placedSince(previous.board, game.board);
    if (previous.phase !== 'finished' && game.phase === 'finished' && grid.current) {
      table.current?.style.setProperty(
        '--gomoku-held',
        `${String(grid.current.getBoundingClientRect().width)}px`,
      );
      timers.current.push(
        window.setTimeout(() => {
          showFive(grid.current, game.result?.lines[0]);
        }, FIVE_MS),
      );
    }
    if (placed.length && last.current) animateClass(last.current, 'fx-rise');
    for (const [order, index] of placed.entries()) {
      const field = grid.current?.children[index] as HTMLElement | undefined;
      if (!field) continue;
      field.style.setProperty('--order', String(order));
      animateClass(field, 'gomoku-landed');
      timers.current.push(
        window.setTimeout(
          () => {
            sound('place');
          },
          order * LAND_MS + SOUND_LAG_MS,
        ),
      );
    }
  }, [game]);

  // A held board size stays only while the window keeps the size it had when the game ended.
  useEffect(() => {
    const release = () => table.current?.style.removeProperty('--gomoku-held');
    window.addEventListener('resize', release);
    const waiting = timers.current;
    return () => {
      window.removeEventListener('resize', release);
      window.clearTimeout(sendTimer.current);
      for (const timer of waiting) window.clearTimeout(timer);
    };
  }, []);

  const send = (action: GomokuAction) => {
    if (sending) return;
    setSending(true);
    window.clearTimeout(sendTimer.current);
    sendTimer.current = window.setTimeout(() => {
      setSending(false);
    }, WAITING_MS);
    onPlay(turnKey(game), action);
  };

  const pick = (index: number) => {
    if (sending) return;
    setMarking((current) => press(game, selfId, current, index));
  };

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!selecting) return;
    const next = arrowTo(event.key, marking.focus);
    if (next !== undefined) {
      event.preventDefault();
      setMarking((current) => ({ ...current, focus: next }));
    } else if (event.key === 'Enter' && marking.focus !== undefined) {
      event.preventDefault();
      pick(marking.focus);
    }
  };

  const { focus, anchor, selected } = marking;
  const preview = new Set<number | undefined>([...(selected ?? game.marks), anchor]);
  const recent = new Set(game.last?.cells);
  const won = new Set(game.result?.lines.flat());
  const next = hints(game, selfId, marking);
  const order = game.phase === 'bid' ? game.marks : [];
  const staked = stakes(game, selfId, coins);
  const spots = staked.length ? placeStakes(game.board, order) : [];

  const remaining = (game.coins ?? 0) - spent(coins);
  const bid = game.bid ?? [];
  const note: NotePart[] = !betting
    ? []
    : locked
      ? [['이대로 걸었어요. 돌이 놓일 때까지 기다려 주세요.']]
      : bidNote(game, selfId, remaining);
  const left = locked ? (game.coins ?? 0) - spent(bid) : remaining;

  const tray = trayText(game, selfId);
  const tags = seatTags(game, selfId);
  const recap = lastParts(game, selfId);
  const message = messageParts(game, selfId);
  const hasBrief = note.length > 0;

  // One row per marked point, numbered as on the board: the point's number, then my chips on it.
  const rows = game.marks.map((index, offset) => (
    <div key={index} className="gomoku-vote">
      <span className="gomoku-order">{offset + 1}</span>
      <strong className="gomoku-where">{location(index)}</strong>
      {!locked && (
        <button
          type="button"
          className="frame secondary"
          aria-label={`${location(index)} 칩 빼기`}
          disabled={(coins[offset] ?? 1) <= 1}
          onClick={() => {
            setCoins((current) => current.map((coin, at) => (at === offset ? coin - 1 : coin)));
          }}
        >
          −
        </button>
      )}
      <span className="gomoku-coin">
        {String(locked ? (bid[offset] ?? '?') : (coins[offset] ?? 1))}
      </span>
      {!locked && (
        <button
          type="button"
          className="frame secondary"
          aria-label={`${location(index)} 칩 더하기`}
          disabled={remaining < 1}
          onClick={() => {
            setCoins((current) => current.map((coin, at) => (at === offset ? coin + 1 : coin)));
          }}
        >
          +
        </button>
      )}
    </div>
  ));

  const purse = (
    <div className="gomoku-wallet">
      <div className={`gomoku-purse${left < 1 ? ' is-spent' : ''}`}>
        <AtlasSprite url={BOARDS_ATLAS} frame={CHIP_STACK} className="gomoku-stack" />
        <span className="gomoku-purse-label">{left < 1 ? '다 걸었어요' : '남은 칩'}</span>
        <p className="gomoku-left">
          <strong>{String(left)}</strong>
          <span>{` / ${String(game.coins ?? 0)}`}</span>
        </p>
      </div>
      <p className="gomoku-note">
        <Note parts={note} />
      </p>
    </div>
  );

  const tableNode = (
    <div ref={table} className={`gomoku-table${game.phase === 'finished' ? ' is-over' : ''}`}>
      <div className="gomoku-head">
        <p
          className={`gomoku-message${game.phase === 'finished' ? ' is-result' : ''}`}
          role="status"
        >
          {message.lead !== undefined && <span className="gomoku-phrase">{message.lead}</span>}
          <span className="gomoku-phrase">
            {message.name !== undefined && <span className="gomoku-name">{message.name}</span>}
            <span>{message.rest}</span>
          </span>
        </p>
        <p ref={last} className="gomoku-last">
          {recap.length > 0 && '지난 라운드'}
          {recap.map((part) => (
            <span key={part.color} className="gomoku-last-part">
              <span className="gomoku-dot"> · </span>
              <span
                aria-hidden="true"
                className={`gomoku-last-stone${part.color ? ' ivory' : ''}`}
              />
              {`${part.words} ${String(part.count)}`}
            </span>
          ))}
        </p>
      </div>
      <div className="gomoku-seats">
        {tags.map((seat) => (
          <span
            key={seat.id}
            className={`gomoku-seat ${seat.color ? 'gomoku-white-label' : 'gomoku-black-label'}`}
          >
            <span aria-hidden="true" className={`gomoku-seat-stone${seat.color ? ' ivory' : ''}`} />
            <span className="gomoku-seat-name">{seat.name}</span>
            {seat.mark && <span className="gomoku-seat-mark">{seat.mark}</span>}
            <span className="gomoku-seat-state">
              {seat.selector && (
                <span className="gomoku-seat-role">
                  <span className="gomoku-gap"> · </span>
                  <span className="gomoku-seat-marker" aria-hidden="true" />
                  고르는 사람
                </span>
              )}
              {seat.done && (
                <span className="gomoku-seat-done">
                  <span className="gomoku-gap"> · </span>
                  <span className="gomoku-badge">완료</span>
                </span>
              )}
            </span>
          </span>
        ))}
      </div>
      <div className="board-fit">
        <div
          ref={grid}
          className="gomoku-grid"
          style={{ '--gomoku-size': GOMOKU_SIZE } as CSSProperties}
          tabIndex={0}
          aria-label="오목판. 방향키로 이동하고 Enter로 지점을 골라요."
          onKeyDown={onKey}
        >
          {Array.from({ length: GOMOKU_FIELDS }, (_, index) => {
            const color = game.board[index] ?? null;
            const place = order.indexOf(index);
            const spot = spots[place];
            const stake = place < 0 ? undefined : staked[place];
            const classes = ['gomoku-cell'];
            if (STARS.has(index)) classes.push('star');
            if (color === 0) classes.push('black');
            if (color === 1) classes.push('ivory');
            if (preview.has(index)) classes.push('marked');
            if (next.has(index)) classes.push('hint');
            if (recent.has(index)) classes.push('recent');
            if (won.has(index)) classes.push('five');
            if (focus === index) classes.push('cursor');
            if (color === null && selecting) classes.push('pickable');
            const style =
              stake !== undefined && spot
                ? ({ '--stake-x': spot[0], '--stake-y': spot[1] } as CSSProperties)
                : undefined;
            return (
              <button
                key={index}
                type="button"
                className={classes.join(' ')}
                tabIndex={-1}
                aria-label={pointLabel(index, color, preview.has(index))}
                {...(place >= 0 ? { 'data-order': place + 1 } : {})}
                {...(stake !== undefined && spot ? { 'data-stake': stake } : {})}
                {...(style ? { style } : {})}
                onClick={() => {
                  pick(index);
                }}
              />
            );
          })}
        </div>
      </div>
      <p className="gomoku-brief">{hasBrief && note.map(([text]) => text).join('')}</p>
      <div className={`gomoku-tray${betting ? ' is-betting' : ''}`}>
        <h3 className="gomoku-title" hidden={betting}>
          {tray.title}
        </h3>
        <p className="gomoku-instructions" hidden={betting}>
          {selecting && anchor !== undefined ? markingNote(marking) : tray.text}
        </p>
        <div className="gomoku-controls">
          {selecting && (
            <button
              type="button"
              className="frame secondary"
              disabled={!selected || sending}
              onClick={() => {
                if (selected)
                  send({ action: 'target', start: selected[0] ?? 0, end: selected[2] ?? 0 });
              }}
            >
              이 세 지점으로 진행
            </button>
          )}
          {betting && (
            <>
              <div className="gomoku-votes">{rows}</div>
              {purse}
              {!locked && (
                <button
                  type="button"
                  className="frame primary gomoku-confirm"
                  disabled={sending}
                  onClick={() => {
                    send({ action: 'bid', coins });
                  }}
                >
                  이대로 칩 걸기
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );

  const info = (
    <div className="match-info">
      <details className="gomoku-rules">
        <summary>규칙 보기</summary>
        {RULES.map((rule) => (
          <p key={rule}>{rule}</p>
        ))}
      </details>
    </div>
  );
  return <>{children({ table: tableNode, info })}</>;
}
