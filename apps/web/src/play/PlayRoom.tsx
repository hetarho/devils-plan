import type { RoomView } from '@archive/contracts';
import { Suspense, useCallback, useEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import { createCubeBoard } from '../games/cube-count/cube-board.ts';
import { screenFor } from '../games/index.ts';
import { holdBidOf } from '../games/hold-bid/select.ts';
import { SCREEN_ENTRIES } from '../games/screens.tsx';
import type { GameAction, ScreenParts } from '../games/screens.tsx';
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

  // Every own-screen game sends through this one callback and shapes its action body in its own entry.
  const act = useCallback(
    (turn: string, action: GameAction) =>
      session.send({
        type: 'game.act',
        gameIndex,
        turn,
        action,
        ...(matchId ? { matchId } : {}),
      }),
    [session, gameIndex, matchId],
  );

  const match = view.match;
  const screen = view.gameId ? screenFor(view.gameId, match) : undefined;
  const holdBid =
    screen?.kind === 'custom' && screen.id === 'hold-bid' ? holdBidOf(match) : undefined;
  const liveHoldBid = holdBid && holdBid.table.stage !== 'finished';
  // A live table that shows the match score keeps it; the room's score then has its own labelled place (PLAY-10).
  const tableScore = useTableScore(view.stage !== 'finished' && view.playing);
  const status = statusModel(view, tableScore || Boolean(liveHoldBid && view.playing));
  const clock = clockModel(view);
  if (liveHoldBid) {
    clock.publicTurn = clock.remaining !== undefined;
    status.question = '';
  }
  const finalResult = status.finished ? resultModel(view) : undefined;
  // A game with a screen of its own is drawn by its entry; the generic match renderer takes the rest.
  // Everything `render` reads is declared above the entry call, so an entry may call `shell` at once.
  const entry = screen?.kind === 'custom' ? SCREEN_ENTRIES[screen.id] : undefined;
  const matchTable =
    match && view.gameId && screen?.kind === 'match' ? (
      <MatchTable
        key={`${view.code}/${String(matchId)}/${String(gameIndex)}`}
        gameId={view.gameId}
        view={match}
        selfId={view.selfId}
        serverTime={view.serverTime}
        onPlay={onPlay}
        info={info}
        createCube={createCubeBoard}
      />
    ) : undefined;
  const placeholder = (
    <p className="empty-list" role="status">
      이 게임 화면은 이어지는 작업에서 옮겨 와요.
    </p>
  );
  const endActions = status.finished ? (
    <EndActionsPanel
      view={view}
      session={session}
      onNotice={(message) => {
        store.getState().setNotice(message);
      }}
    />
  ) : undefined;
  /** `withPlaceholder` is true only when no entry drew anything and the game is still running. */
  const render = (parts: ScreenParts | undefined, withPlaceholder: boolean): ReactNode => {
    const table = matchTable ?? (withPlaceholder && !status.finished ? placeholder : undefined);
    return (
      <PlayShell
        status={status}
        clock={clock}
        epoch={view}
        standings={standings(view)}
        {...(finalResult
          ? { winner: finalResult.winner, results: <FinalStandings model={finalResult} /> }
          : {})}
        {...(status.roomScore ? { roomScore: status.roomScore } : {})}
        {...(endActions || parts?.actions ? { actions: endActions ?? parts?.actions } : {})}
        {...(parts?.puzzle ? { puzzle: parts.puzzle } : {})}
        warnings={warnings}
        connectionLost={connection !== 'open'}
        onLeave={() => {
          warnings.getState().clear();
          session.leave();
        }}
        table={parts?.table ?? table}
        tableInfo={
          <>
            {parts?.info}
            <SharedSlot node={info} />
          </>
        }
      />
    );
  };
  const shell = (parts?: ScreenParts): ReactNode => render(parts, false);
  const own = entry?.({ view, finished: status.finished, send: session.send, act, onPlay, shell });
  return (
    <PlayWarnings.Provider value={warnings}>
      {own ? (
        <Suspense fallback={render(undefined, false)}>{own}</Suspense>
      ) : (
        render(undefined, true)
      )}
    </PlayWarnings.Provider>
  );
}
