import { useThemeImageAssets } from '../../themes/preference.ts';
import { ThemeImage } from '../../themes/ThemeImage.tsx';
import type { ClientMessage, RoomView } from '@archive/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';
import type { PuzzleSlots } from '../../play/PlayShell.tsx';
import { animateClass, sound } from '../../ui/effects.ts';
import { CubeStage } from '../cube-count/CubeStage.tsx';
import {
  choosingFlags,
  isCube,
  mayAnswer,
  nextLabel,
  puzzleOf,
  resultLines,
  showRoster,
  slideAt,
  solveRoster,
  statusLine,
  togglePick,
} from './observation-model.ts';
import type { Grid, Puzzle, Slide } from './observation-model.ts';

// The screen of the two observation quizzes in the play shell (T167). The shell draws the frame, the clock and
// the game information; this gives it the board, the answer form, the status lines and the round buttons, with
// the legacy class names so the ported CSS applies. Every control sends the action the legacy control sent.

export type Send = (message: ClientMessage) => unknown;

export interface ObservationParts {
  table: ReactNode;
  puzzle: PuzzleSlots;
  /** The result box and the solve roster, which belong to the game information. */
  info: ReactNode;
  /** The host's round buttons. */
  actions: ReactNode;
}

const round = (view: RoomView) => ({
  gameIndex: view.gameIndex,
  round: view.round,
  ...(view.matchId ? { matchId: view.matchId } : {}),
});

/** Which board this is: a new round, phase or game restarts the observation and the draft. */
const boardKey = (view: RoomView) =>
  [
    view.code,
    view.matchId,
    view.gameIndex,
    view.round,
    view.startedAt,
    puzzleOf(view)?.phase ?? '',
  ].join('/');

const flagCode = (path: string) =>
  ((path.split('/').at(-1) ?? '').split('.')[0] ?? '').toUpperCase();

function PuzzleGrids({
  content,
  onPick,
  selected,
  allowed,
  max,
}: {
  content: Pick<Slide, 'notes' | 'grids'>;
  onPick?: (action: string) => void;
  selected?: readonly string[];
  allowed?: boolean;
  max?: number;
}) {
  return (
    <>
      {content.notes.length > 0 && (
        <ul className="puzzle-notes">
          {content.notes.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {content.grids.map((grid: Grid, block) => (
        <section className="puzzle-grid-block" key={`${String(block)}/${grid.label}`}>
          {grid.label && <h3>{grid.label}</h3>}
          <div
            className={`puzzle-grid${grid.cells.some((cell) => cell.image) ? ' flag-grid' : ''}${grid.columns === 1 ? ' is-observation' : ''}`}
            style={{ '--columns': grid.columns } as React.CSSProperties}
            data-layout={grid.layout}
          >
            {grid.cells.map((cell, index) => {
              const image = cell.image ? (
                <ThemeImage
                  src={cell.image}
                  alt=""
                  fallback={<span className="puzzle-flag-code">{flagCode(cell.image)}</span>}
                />
              ) : null;
              if (cell.action === undefined) {
                return (
                  <div
                    key={index}
                    className="puzzle-tile"
                    data-tone={cell.tone === '' ? undefined : cell.tone}
                    data-result={cell.result}
                  >
                    {cell.text}
                    {image}
                  </div>
                );
              }
              const action = cell.action;
              const pressed = selected?.includes(action) ?? false;
              return (
                <button
                  key={index}
                  type="button"
                  className="puzzle-tile"
                  data-tone={cell.tone === '' ? undefined : cell.tone}
                  data-result={cell.result}
                  data-pick={action}
                  aria-pressed={pressed}
                  aria-label={`${String(Math.floor(index / grid.columns) + 1)}행 ${String((index % grid.columns) + 1)}열 ${cell.text || (cell.image ? flagCode(cell.image) : '')}`}
                  disabled={
                    !allowed || (!pressed && selected !== undefined && selected.length === max)
                  }
                  onClick={() => {
                    onPick?.(action);
                  }}
                >
                  {cell.text}
                  {image}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}

/** The seconds left on the round's countdown, as the big number over the board (legacy #round-countdown). */
function Countdown({ view }: { view: RoomView }) {
  const [text, setText] = useState('');
  const node = useRef<HTMLParagraphElement>(null);
  const remaining =
    view.stage === 'countdown' && view.nextAt ? view.nextAt - view.serverTime : undefined;
  useEffect(() => {
    if (remaining === undefined) {
      setText('');
      return;
    }
    const deadline = performance.now() + remaining;
    let last = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const left = deadline - performance.now();
      const next = String(Math.max(1, Math.ceil(left / 1000)));
      if (next !== last) {
        last = next;
        setText(next);
        animateClass(node.current, 'fx-pop');
        sound('tick');
      }
      if (left > 0) timer = setTimeout(tick, Math.min(100, left));
    };
    tick();
    return () => {
      clearTimeout(timer);
    };
  }, [remaining, view.matchId, view.round]);
  return (
    <p id="round-countdown" role="status" ref={node} hidden={remaining === undefined}>
      {remaining === undefined ? '' : text}
    </p>
  );
}

/**
 * Builds the parts of the observation screen from the room view. `children` places them in the play shell.
 * The flash sequence runs from the server's clock, so a seat that opens the screen late sees the same slide.
 */
export function ObservationGame({
  view,
  send,
  children,
}: {
  view: RoomView;
  send: Send;
  children: (parts: ObservationParts) => ReactNode;
}) {
  const puzzle = puzzleOf(view);
  return puzzle ? (
    <Observation view={view} puzzle={puzzle} send={send}>
      {children}
    </Observation>
  ) : null;
}

function Observation({
  view,
  puzzle,
  send,
  children,
}: {
  view: RoomView;
  puzzle: Puzzle;
  send: Send;
  children: (parts: ObservationParts) => ReactNode;
}) {
  const cube = isCube(view);
  const imageAssets = useThemeImageAssets();
  const key = boardKey(view);
  const input = puzzle.input;

  // The round's own clock: where in the flash sequence this seat is, kept across the views of one phase.
  const started = useRef({ key: '', at: 0 });
  if (started.current.key !== key) {
    started.current = {
      key,
      at: performance.now() - Math.max(0, view.serverTime - (view.startedAt ?? view.serverTime)),
    };
  }
  const [, setTick] = useState(0);
  const current = slideAt(puzzle.memory, performance.now() - started.current.at);
  const slide = current?.slide;
  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(
      () => {
        setTick((value) => value + 1);
      },
      Math.min(current.remaining + 5, 250),
    );
    return () => {
      clearTimeout(timer);
    };
  });
  const ready = current === undefined;

  // Pictures of the flash sequence load before their slide is due.
  useEffect(() => {
    if (!imageAssets) return;
    for (const src of new Set(
      puzzle.memory.flatMap((item) =>
        item.grids.flatMap((grid) => grid.cells.map((cell) => cell.image)),
      ),
    )) {
      if (src) new Image().src = src;
    }
  }, [imageAssets, puzzle.memory]);

  const allowed = mayAnswer(view);
  const [selection, setSelection] = useState<string[]>(() => [...(puzzle.draft ?? [])]);
  useEffect(() => {
    setSelection([...(puzzle.draft ?? [])]);
    // A new board restarts the draft from what the server kept.
  }, [key]);
  const max = input.max;
  const choosing = choosingFlags(view);
  const pick = (action: string) => {
    if (!allowed || !ready) return;
    const next = togglePick(selection, action, max);
    setSelection(next);
    if (choosing) send({ type: 'game.draft', ...round(view), value: next });
  };
  const clear = () => {
    setSelection([]);
    if (choosing) send({ type: 'game.draft', ...round(view), value: [] });
  };

  const [guess, setGuess] = useState('');
  useEffect(() => {
    // A new round starts with an empty field.
    setGuess('');
  }, [key]);
  const formShown = ready && allowed;
  const canSubmit = input.mode === 'number' || selection.length >= input.min;
  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ready || !allowed) return;
    if (input.mode === 'number') {
      if (guess === '' || !Number.isFinite(Number(guess))) return;
      send({ type: 'game.answer', ...round(view), value: Number(guess) });
      return;
    }
    if (selection.length < input.min) return;
    send({ type: 'game.answer', ...round(view), value: [...selection] });
  };

  const host = view.selfId === view.hostId;
  const waiting = view.stage === 'question' && view.submitted;
  const revealed = view.stage === 'reveal';
  const status = statusLine(view);
  const lines = resultLines(view);
  const roster = useMemo(() => (showRoster(view) ? solveRoster(view) : []), [view]);

  const clockText = puzzle.answerWindow
    ? slide && !slide.grids.length
      ? '보기 준비 중'
      : ''
    : `관찰 중 · ${String(Math.ceil((current?.remaining ?? 0) / 1000))}초`;

  const table = cube ? (
    <>
      <Countdown view={view} />
      <CubeStage
        board={puzzle.board ?? []}
        serverTime={view.serverTime}
        startedAt={view.startedAt ?? view.serverTime}
      />
    </>
  ) : (
    <>
      <Countdown view={view} />
      {slide ? (
        <>
          <p className="observation-clock" hidden={!clockText}>
            {clockText}
          </p>
          <PuzzleGrids content={slide} />
        </>
      ) : (
        <PuzzleGrids
          content={puzzle}
          onPick={pick}
          selected={input.mode === 'pick' ? selection : []}
          allowed={allowed}
          max={max}
        />
      )}
    </>
  );

  const parts: ObservationParts = {
    table,
    puzzle: {
      canvas: cube,
      progress: view.stage !== 'finished' && (
        <div className="progress" aria-hidden="true">
          {Array.from({ length: view.roundLimit ?? 0 }, (_, index) => (
            <i
              key={index}
              className={index < view.round ? 'past' : index === view.round ? 'active' : ''}
            />
          ))}
        </div>
      ),
      help: (
        <p id="question-help" className="subtle" hidden={!(cube && formShown)}>
          가려진 큐브도 포함해 숫자를 입력하세요.
        </p>
      ),
      move: (
        <form id="answer-form" className="form" hidden={!formShown} onSubmit={submit}>
          <div id="answer-controls" className="form">
            {input.mode === 'number' ? (
              <>
                <label htmlFor="answer">전체 큐브 개수</label>
                <input
                  id="answer"
                  required
                  autoComplete="off"
                  type="number"
                  inputMode="numeric"
                  min={input.min}
                  max={input.max}
                  step={1}
                  value={guess}
                  onChange={(event) => {
                    setGuess(event.target.value);
                  }}
                />
              </>
            ) : (
              <>
                <p className="subtle pick-status" aria-live="polite">
                  {`${String(selection.length)}개 선택 · 최대 ${String(max)}개`}
                </p>
                <button
                  type="button"
                  className="muted-button"
                  hidden={!selection.length}
                  onClick={clear}
                >
                  선택 지우기
                </button>
              </>
            )}
          </div>
          <button className="frame primary" type="submit" disabled={!canSubmit}>
            {cube ? '개수 맞히기' : '고른 국기 확정'}
          </button>
        </form>
      ),
      status: (
        <p id="answer-status" className="subtle intro" role="status" hidden={!status}>
          {status}
        </p>
      ),
    },
    info: (
      <>
        {lines.length > 0 && (
          <div className="frame reveal-box" role="status">
            {lines.map((line) => (
              <span key={line.text} className={line.className === '' ? undefined : line.className}>
                {line.text}
              </span>
            ))}
          </div>
        )}
        {roster.length > 0 && (
          <ul className="players" aria-label="참가자 진행 현황">
            {roster.map((row) => (
              <li key={row.id} data-solved={row.solved ? '' : undefined}>
                <span>{row.name}</span>
                <span>{row.status}</span>
              </li>
            ))}
          </ul>
        )}
      </>
    ),
    actions: (
      <>
        <button
          type="button"
          className="frame secondary full"
          hidden={!host || !waiting || cube || Boolean(view.answerUntil)}
          onClick={() => {
            send({ type: 'room.reveal', ...round(view) });
          }}
        >
          지금 채점하기
        </button>
        <button
          type="button"
          className="frame primary full"
          hidden={!host || !revealed}
          onClick={() => {
            send({ type: 'room.next', ...round(view) });
          }}
        >
          {nextLabel(view)}
        </button>
      </>
    ),
  };
  return <>{children(parts)}</>;
}
