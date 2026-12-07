import type { RoomView } from '@archive/contracts';
import { useCallback, useEffect, useMemo } from 'react';
import { screenFor } from '../games/index.ts';
import { MatchTable } from '../match/MatchTable.tsx';
import type { OnPlay } from '../match/match-view.ts';
import { SharedSlot } from '../match/NodeSlot.tsx';
import { EndActionsPanel, FinalStandings, resultModel, useTableScore } from '../results/index.ts';
import type { Session } from '../net/session.ts';
import { useApp } from '../store.ts';
import type { AppStore } from '../store.ts';
import { PlayShell } from './PlayShell.tsx';
import { clockModel, standings, statusModel } from './play-model.ts';
import { PlayWarnings } from './warnings-context.ts';
import { createWarningStore } from './warnings.ts';

/**
 * A running game or its result inside the play shell. A game the server draws with boards and controls plays on
 * the generic match renderer; a game with a screen of its own shows a placeholder until its screen task.
 */
export function PlayRoom({
  store,
  session,
  view,
}: {
  store: AppStore;
  session: Session;
  view: RoomView;
}) {
  const warnings = useMemo(() => createWarningStore(), []);
  const connection = useApp(store, (state) => state.connection.status);
  const notice = useApp(store, (state) => state.notice);

  // A refused action reaches its author as the private warning, not as the page notice (PLAY-8).
  useEffect(() => {
    if (!notice) return;
    warnings.getState().show(notice);
    store.getState().setNotice(null);
  }, [notice, store, warnings]);
  useEffect(() => {
    if (connection === 'open') warnings.getState().reconnected();
  }, [connection, warnings]);
  // Leaving the match clears the warning.
  useEffect(
    () => () => {
      warnings.getState().clear();
    },
    [warnings],
  );

  // The box the match files its standings and records into, shown in the game information (legacy #table-info).
  const info = useMemo(() => {
    const box = document.createElement('div');
    box.className = 'table-info';
    return box;
  }, []);
  const { gameIndex, matchId } = view;
  const onPlay = useCallback<OnPlay>(
    (_trigger, turn, action) =>
      session.send({
        type: 'game.act',
        gameIndex,
        turn,
        action: action as { type: string },
        ...(matchId ? { matchId } : {}),
      }),
    [session, gameIndex, matchId],
  );

  // A live table that shows the match score keeps it; the room's score then has its own labelled place (PLAY-10).
  const tableScore = useTableScore(view.stage !== 'finished' && view.playing);
  const status = statusModel(view, tableScore);
  const finalResult = status.finished ? resultModel(view) : undefined;
  const match = view.match;
  const screen = view.gameId ? screenFor(view.gameId, match) : undefined;
  const table =
    match && view.gameId && screen?.kind === 'match' ? (
      <MatchTable
        key={`${view.code}/${String(matchId)}/${String(gameIndex)}`}
        gameId={view.gameId}
        view={match}
        selfId={view.selfId}
        serverTime={view.serverTime}
        onPlay={onPlay}
        info={info}
      />
    ) : status.finished ? undefined : (
      <p className="empty-list" role="status">
        이 게임 화면은 이어지는 작업에서 옮겨 와요.
      </p>
    );
  return (
    <PlayWarnings.Provider value={warnings}>
      <PlayShell
        status={status}
        clock={clockModel(view)}
        epoch={view}
        standings={standings(view)}
        {...(finalResult
          ? { winner: finalResult.winner, results: <FinalStandings model={finalResult} /> }
          : {})}
        {...(status.roomScore ? { roomScore: status.roomScore } : {})}
        {...(status.finished
          ? {
              actions: (
                <EndActionsPanel
                  view={view}
                  session={session}
                  onNotice={(message) => {
                    store.getState().setNotice(message);
                  }}
                />
              ),
            }
          : {})}
        warnings={warnings}
        connectionLost={connection !== 'open'}
        onLeave={() => {
          warnings.getState().clear();
          session.leave();
        }}
        table={table}
        tableInfo={<SharedSlot node={info} />}
      />
    </PlayWarnings.Provider>
  );
}
