import { GAMES, GAME_BY_ID, levelRows } from '@archive/engine/display';
import type { LevelChange, LevelRow } from '@archive/engine/display';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Sheet } from '../ui/Sheet.tsx';
import { gameLevelLabel } from './screen-logic.ts';

// What a game difficulty sets for a game (GAMES-21): a summary of one fixed height beside the level control
// and the full list in the sheet. Every value, name and unit comes from `levelRows` of the level table.

const SAME_TEXT = '난이도 단계가 없는 게임이에요';
// A change is told by its symbol and its name as well as by its colour.
const MARKS: Record<LevelChange, { symbol: string; name: string }> = {
  up: { symbol: '▲', name: '이전보다 높음' },
  down: { symbol: '▼', name: '이전보다 낮음' },
  changed: { symbol: '◆', name: '이전과 다름' },
};

function Mark({ change }: { change: LevelChange }) {
  const { symbol, name } = MARKS[change];
  return (
    <span className={`level-mark is-${change}`} role="img" aria-label={name} title={name}>
      {symbol}
    </span>
  );
}

function Row({ row, as: Tag = 'span' }: { row: LevelRow; as?: 'span' | 'li' }) {
  return (
    <Tag className="level-row">
      <span className="level-label">{row.label}</span>{' '}
      <strong className="level-value">{row.text}</strong>
      {row.change && (
        <>
          {' '}
          <Mark change={row.change} />
        </>
      )}
    </Tag>
  );
}

interface Group {
  stage: string | undefined;
  stageName: string | undefined;
  rows: LevelRow[];
}

/** The rows of a match whose stages are other games carry their stage; the first row of each stage names it. */
export function groupRows(rows: readonly LevelRow[]): Group[] {
  const list: Group[] = [];
  for (const row of rows) {
    const last = list.at(-1);
    if (last && last.stage === row.stage) last.rows.push(row);
    else list.push({ stage: row.stage, stageName: row.stageName, rows: [row] });
  }
  return list;
}

export interface LevelSummaryProps {
  gameId: string;
  level: string;
  variant?: string;
  /** The level shown before, for the change marks. */
  previous?: string;
}

/** The full list of the values a level sets, read-only: the sheet's body and a running game's information. */
export function LevelList({ gameId, level, previous }: LevelSummaryProps) {
  const { none, rows } = levelRows(gameId, level, previous === undefined ? {} : { previous });
  return (
    <div className="level-sheet">
      {none && <p>{SAME_TEXT}</p>}
      {groupRows(rows).map((group) => (
        <Fragment key={group.stage ?? ''}>
          {group.stageName && <h3>{group.stageName}</h3>}
          <ul className="level-list">
            {group.rows.map((row) => (
              <Row key={`${row.stage ?? ''}:${row.key}`} row={row} as="li" />
            ))}
          </ul>
        </Fragment>
      ))}
    </div>
  );
}

/**
 * One line of rows clipped with "…", a "자세히" button while any row is clipped, and one line for a game
 * whose rules are the same at every level. The block keeps one height, so it never pushes the start button.
 */
export function LevelSummary(props: LevelSummaryProps) {
  const { gameId, level, previous, variant } = props;
  const block = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);
  const [open, setOpen] = useState(false);
  const { none, rows } = gameId
    ? levelRows(gameId, level, previous === undefined ? {} : { previous })
    : { none: false, rows: [] };

  useEffect(() => {
    const node = block.current;
    const text = line.current;
    if (!node || !text) {
      setClipped(false);
      return;
    }
    const fit = () => {
      setClipped(text.scrollHeight > text.clientHeight + 1);
    };
    fit();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [gameId, level, previous]);

  const groups = groupRows(rows);
  const text = none
    ? SAME_TEXT
    : groups
        .map((group) =>
          [group.stageName, group.rows.map((row) => `${row.label} ${row.text}`).join(' · ')]
            .filter(Boolean)
            .join(' '),
        )
        .join(' / ');
  const entry =
    variant === undefined
      ? undefined
      : GAMES.find(
          (row) => row.bundle === 'legend' && row.engine === gameId && row.variant === variant,
        );
  const name = (entry ?? GAME_BY_ID.get(gameId))?.name ?? '';
  return (
    <div
      id="picker-levels"
      ref={block}
      className="level-summary"
      role="group"
      aria-label="난이도 값"
      aria-live="polite"
    >
      {gameId && (
        <span className="level-line" ref={line} title={text}>
          {none
            ? SAME_TEXT
            : groups.map((group, index) => (
                <Fragment key={group.stage ?? ''}>
                  {index > 0 && ' / '}
                  {group.stageName && (
                    <>
                      <span className="level-stage">{group.stageName}</span>{' '}
                    </>
                  )}
                  {group.rows.map((row, rowIndex) => (
                    <Fragment key={row.key}>
                      {rowIndex > 0 && ' · '}
                      <Row row={row} />
                    </Fragment>
                  ))}
                </Fragment>
              ))}
        </span>
      )}
      {gameId && rows.length > 0 && (
        <>
          <button
            type="button"
            className="level-more"
            style={{ visibility: clipped ? 'visible' : 'hidden' }}
            aria-label="난이도 값 자세히 보기"
            onClick={() => {
              setOpen(true);
            }}
          >
            자세히
          </button>
          <Sheet open={open} onOpenChange={setOpen} title={`${name} · ${gameLevelLabel(level)}`}>
            <LevelList {...props} />
          </Sheet>
        </>
      )}
    </div>
  );
}
