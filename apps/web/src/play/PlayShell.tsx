import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { LevelList } from '../screens/LevelSummary.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { AnswerClock } from './AnswerClock.tsx';
import { GameWarning } from './GameWarning.tsx';
import type { ClockModel, LevelInfo, StandingRow, StatusModel } from './play-model.ts';
import type { WarningStore } from './warnings.ts';
// The legacy page order: tabletop, match, tables, then play, so the shell's rules win as before.
import './styles/tabletop.css';
import '../match/styles/match.css';
import './styles/tables.css';
import './styles/play.css';
import './styles/root.css';
import './styles/table-materials.css';

// The play shell every game screen shares (DESIGN-7): one screen that fills the viewport and is played without
// scrolling. The title, origin and settings share one row; the table and my move fill the rest; the status
// strip carries the public countdown first on a narrow screen (PLAY-12); what is only consulted is put away
// and opens in the sheet. The class names and ids are the legacy ones, so the copied play.css applies.

/** The window where the status becomes one line over the table (legacy play.css). */
const NARROW_QUERY = '(max-width: 1179px), (max-height: 599px)';

function useNarrow(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(NARROW_QUERY);
      query.addEventListener('change', notify);
      return () => {
        query.removeEventListener('change', notify);
      };
    },
    () => window.matchMedia(NARROW_QUERY).matches,
    () => false,
  );
}

/**
 * A game without a table of its own (the observation quizzes) keeps its question and answer in the status panel,
 * beside the board or under it (DESIGN-7): the panel's lines, in the order they are read.
 */
export interface PuzzleSlots {
  /** The round bars under the round row. */
  progress?: ReactNode;
  /** The hint under the question. */
  help?: ReactNode;
  /** My move: the answer form. */
  move: ReactNode;
  /** The line under the clock: waiting, feedback or the next step. */
  status?: ReactNode;
  /** The board is a canvas that fills the stage, not a padded table. */
  canvas?: boolean;
}

export interface PlayShellProps {
  status: StatusModel;
  clock: ClockModel;
  /** Changes with each new view so the clock restarts its count. */
  epoch: unknown;
  /** The standings the game information lists. */
  standings: readonly StandingRow[];
  /** The result lines (outcome) that lead the game information once the game is over. */
  winner?: string;
  /** The settled standings of a finished game; they replace the plain list and come first (PLAY-11). */
  results?: ReactNode;
  /** The room's cumulative score, labelled by its scope (PLAY-10). */
  roomScore?: string;
  /** The table and my move; absent for a game that has no table yet. */
  table?: ReactNode;
  /** Buttons that move the round on, under the status strip's content. */
  actions?: ReactNode;
  warnings: WarningStore;
  connectionLost: boolean;
  onLeave: () => void;
  /** The table's own game information (standings and records a match files there), after the room score. */
  tableInfo?: ReactNode;
  /** Present for a game that answers in the status panel instead of on a table (see `PuzzleSlots`). */
  puzzle?: PuzzleSlots;
  /** A viewer that is not seated sees "관전 중". */
  onClockExpire?: (() => void) | undefined;
}

function Information({
  standings,
  winner,
  results,
  roomScore,
  tableInfo,
  levelInfo,
}: Pick<PlayShellProps, 'standings' | 'winner' | 'results' | 'roomScore' | 'tableInfo'> & {
  levelInfo?: LevelInfo | undefined;
}) {
  return (
    <>
      {winner && (
        <p className="winner display-text" role="status">
          {winner}
        </p>
      )}
      {results}
      {!results && standings.length > 0 && (
        <ul className="players" aria-label="순위">
          {standings.map((row) => (
            <li key={row.id} data-me={row.me ? '' : undefined}>
              <span>
                {row.rank}. {row.name}
                {row.me ? ' (나)' : ''}
              </span>
              <span>{row.score}점</span>
            </li>
          ))}
        </ul>
      )}
      {roomScore && (
        <p className="room-score">
          <span>방 누적 점수</span> <b className="display-text">{roomScore}</b>
        </p>
      )}
      {tableInfo}
      {levelInfo && (
        <section className="level-info" aria-label="게임 난이도 값">
          <LevelList {...levelInfo} />
        </section>
      )}
    </>
  );
}

export function PlayShell(props: PlayShellProps) {
  const { status, clock, epoch, table, actions, warnings, connectionLost, onLeave, puzzle } = props;
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  const info = useRef<HTMLDivElement>(null);
  const [clipped, setClipped] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  // A wide window keeps the information beside the table: it shows what fits and the rest opens in the sheet.
  useEffect(() => {
    const node = info.current;
    if (!node) return;
    const measure = () => {
      setClipped(node.scrollHeight > node.clientHeight + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  });

  // On a narrow window the final result comes out in the sheet once when the game ends (DESIGN-7).
  const announced = useRef(false);
  useEffect(() => {
    if (!status.finished) {
      announced.current = false;
      return;
    }
    if (narrow && !announced.current) {
      announced.current = true;
      setOpen(true);
    }
  }, [status.finished, narrow]);

  return (
    <section id="game" className="screen" aria-labelledby="game-heading">
      <GameWarning
        store={warnings}
        connectionLost={connectionLost}
        returnFocus={() => heading.current}
      />
      <button type="button" className="muted-button" data-leave onClick={onLeave}>
        ← <span className="shell-long">방 </span>나가기
      </button>
      <header className="screen-heading">
        <div>
          <h1 id="game-heading" tabIndex={-1} ref={heading}>
            {status.heading}
          </h1>
          <p id="game-origin" className="game-origin" hidden={!status.origin}>
            {status.origin}
          </p>
          <p id="game-settings" className="subtle intro">
            {status.settings}
          </p>
          <p id="spectator-badge" className="spectator-badge" hidden={!status.spectator}>
            관전 중
          </p>
        </div>
      </header>
      <div
        className={`game-layout ${table ? (puzzle ? '' : 'table-layout') : 'finished-layout'}`}
        id="game-layout"
      >
        {table && (
          <div className="frame panel board-panel" id="board-panel">
            <div
              className={`board-stage${puzzle && !puzzle.canvas ? ' is-puzzle' : ''}`}
              id="board-stage"
            >
              {puzzle?.canvas ? table : <div id="variant-board">{table}</div>}
            </div>
          </div>
        )}
        <aside className="frame panel answer-panel">
          <div className="round-row">
            <span id="round-label">{status.round}</span>
            <span className="round-meta">
              <span
                id="score-label"
                hidden={!status.score}
                data-series={status.series ? '' : undefined}
              >
                {status.score}
              </span>
            </span>
          </div>
          {puzzle?.progress}
          <h2 id="question">{status.question}</h2>
          {puzzle?.help}
          {puzzle?.move}
          <AnswerClock clock={clock} epoch={epoch} onExpire={props.onClockExpire} />
          {puzzle?.status}
          <button
            type="button"
            id="info-toggle"
            ref={toggle}
            className={`muted-button info-toggle${clipped ? ' is-clipped' : ''}`}
            aria-expanded={open}
            aria-controls="play-info"
            onClick={() => {
              setOpen(true);
            }}
          >
            <span className="shell-long">게임 </span>정보
          </button>
          <div id="play-info" ref={info} className={`play-info${clipped ? ' is-clipped' : ''}`}>
            <Information
              standings={props.standings}
              {...(props.winner ? { winner: props.winner } : {})}
              results={props.results}
              {...(props.roomScore ? { roomScore: props.roomScore } : {})}
              tableInfo={props.tableInfo}
              levelInfo={status.levelInfo}
            />
          </div>
          <div id="round-actions">{actions}</div>
        </aside>
      </div>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) toggle.current?.focus({ preventScroll: true });
        }}
        title="게임 정보"
      >
        <div className="play-info">
          <Information
            standings={props.standings}
            {...(props.winner ? { winner: props.winner } : {})}
            results={props.results}
            {...(props.roomScore ? { roomScore: props.roomScore } : {})}
            tableInfo={props.tableInfo}
            levelInfo={status.levelInfo}
          />
        </div>
      </Sheet>
    </section>
  );
}
