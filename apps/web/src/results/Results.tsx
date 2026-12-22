import type { RoomView } from '@archive/contracts';
import { DEFAULT_GAME_LEVEL, hasSteps } from '@archive/engine/display';
import type { GameLevel } from '@archive/engine/display';
import { useState } from 'react';
import type { Session } from '../net/session.ts';
import { LevelSummary } from '../screens/LevelSummary.tsx';
import { endActions, replayDefault, REPLAY_LEVELS } from './results-model.ts';
import type { ResultModel } from './results-model.ts';

// The final result sheet and the buttons that move a finished room on (PLAY-9, PLAY-11). The standings come
// first; the per-game scores, tie-break and pieces fold under each row.

const NOT_CONNECTED = '연결이 끊겼어요. 연결이 돌아오면 다시 시도해 주세요.';

/** The standings list of a finished game, in the legacy `ul.players` markup. */
export function FinalStandings({ model }: { model: ResultModel }) {
  return (
    <ul className="players" id="standings" aria-label="순위">
      {model.rows.map((row) => (
        <li key={row.id} data-rank={row.rank} data-me={row.me ? '' : undefined}>
          <div className="standing-row">
            <span>{row.label}</span>
            <span>{row.score}</span>
          </div>
          {row.tie && <span className="subtle">{row.tie}</span>}
          {row.pieces && <span className="standing-pieces">{row.pieces}</span>}
          {row.perGame.length > 0 && (
            <details>
              <summary>게임별 점수</summary>
              <dl>
                {row.perGame.map((game, index) => (
                  <div key={`${String(index)}:${game.name}`} style={{ display: 'contents' }}>
                    <dt>{game.name}</dt>
                    <dd>{game.score}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

/** 한 판 더 (PLAY-9): the levels the game picker offers, the played one preselected, with its values shown. */
function ReplayChoice({ view, send }: { view: RoomView; send: (level?: GameLevel) => void }) {
  const [{ level, previous }, setLevel] = useState<{ level: GameLevel; previous?: GameLevel }>({
    level: replayDefault(view),
  });
  const steps = view.gameId === undefined || hasSteps(view.gameId);
  return (
    <div id="replay-choice" className="replay-choice">
      {view.gameId && (
        <LevelSummary
          gameId={view.gameId}
          level={level}
          {...(view.settings.matchVariant ? { variant: view.settings.matchVariant } : {})}
          {...(previous === undefined ? {} : { previous })}
        />
      )}
      <label>
        <span className="replay-caption">게임 난이도</span>{' '}
        {steps ? (
          <select
            id="replay-difficulty"
            value={level}
            onChange={(event) => {
              setLevel({ level: event.target.value as GameLevel, previous: level });
            }}
          >
            {REPLAY_LEVELS.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
        ) : (
          // A game without steps shows "-" and offers no choice (GAMES-21).
          <select id="replay-difficulty" disabled value="">
            <option value="">-</option>
          </select>
        )}
      </label>
      <button
        type="button"
        className="frame primary"
        id="replay"
        onClick={() => {
          send(steps ? level : undefined);
        }}
      >
        한 판 더
      </button>
    </div>
  );
}

/** What a finished game offers under the status strip: 한 판 더, the way back, or the tournament's next step. */
export function EndActionsPanel({
  view,
  session,
  onNotice,
}: {
  view: RoomView;
  session: Session;
  onNotice: (message: string | null) => void;
}) {
  const actions = endActions(view);
  const send = (message: Parameters<Session['send']>[0]) => {
    onNotice(session.send(message) ? null : NOT_CONNECTED);
  };
  return (
    <>
      {actions.wait && (
        <p id="answer-status" className="subtle intro" role="status">
          {actions.wait}
        </p>
      )}
      {actions.replay && (
        <ReplayChoice
          key={view.matchId ?? view.gameIndex}
          view={view}
          send={(difficulty) => {
            send({ type: 'room.replay', difficulty: difficulty ?? DEFAULT_GAME_LEVEL });
          }}
        />
      )}
      {actions.rematch && (
        <button
          type="button"
          className="frame primary full"
          id="rematch"
          onClick={() => {
            send({ type: 'room.rematch' });
          }}
        >
          {actions.rematch}
        </button>
      )}
      {actions.settle && (
        <button
          type="button"
          className="frame primary full"
          id="settle-stage"
          onClick={() => {
            send({ type: 'room.tournament', step: { kind: 'settle' } });
          }}
        >
          결과 확정하고 계속
        </button>
      )}
    </>
  );
}
