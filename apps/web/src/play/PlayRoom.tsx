import type { RoomView } from '@archive/contracts';
import { Suspense, lazy, useCallback, useEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import { createCubeBoard } from '../games/cube-count/cube-board.ts';
import { screenFor } from '../games/index.ts';
import { holdBidOf } from '../games/hold-bid/hold-bid-model.ts';
import { aiLabelsOf, seatOf, wallOf } from '../games/boundary/wall-model.ts';
import { aiLabel } from '../screens/screen-logic.ts';
import type { WallAction } from '../games/boundary/wall-model.ts';
import { gomokuOf, seatOf as gomokuSeatOf } from '../games/link-auction/gomoku-model.ts';
import type { GomokuAction } from '../games/link-auction/gomoku-model.ts';
import { gemOf, seatOf as gemSeatOf } from '../games/gem-exchange/gem-model.ts';
import type { GemAction } from '../games/gem-exchange/gem-model.ts';
import { auctionOf, seatOf as auctionSeatOf } from '../games/auction-mosaic/auction-model.ts';
import type { AuctionAction } from '../games/auction-mosaic/auction-model.ts';
import { heavyOf, seatOf as heavySeatOf } from '../games/shelf/shelf-model.ts';
import type { HeavyAction } from '../games/shelf/shelf-model.ts';
import { circuitOf, seatOf as circuitSeatOf } from '../games/circuit/circuit-model.ts';
import type { CircuitAction } from '../games/circuit/circuit-model.ts';
import { symmetricOf } from '../games/symmetric/symmetric-model.ts';
import type { SymmetricAction } from '../games/symmetric/symmetric-model.ts';
import { spotOf } from '../games/spot-diff/spot-model.ts';
import type { SpotAction } from '../games/spot-diff/spot-model.ts';
import { gardenOf } from '../games/garden/garden-model.ts';
import { gradationOf, seatOf as gradationSeatOf } from '../games/gradation/gradation-model.ts';
import type { GradationAction } from '../games/gradation/gradation-model.ts';
import type { GardenMove } from '../games/garden/garden-model.ts';
import type { ObservationParts } from '../games/observation/ObservationGame.tsx';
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

// The observation screen (Cube Count and Flags) comes down with those games only: it carries the cube scene (ARCH-10).
const ObservationGame = lazy(() =>
  import('../games/observation/ObservationGame.tsx').then((module) => ({
    default: module.ObservationGame,
  })),
);

// Wall Go's screen likewise comes down only with its own game.
const WallGame = lazy(() =>
  import('../games/boundary/WallGame.tsx').then((module) => ({ default: module.WallGame })),
);

const HoldBidGame = lazy(() =>
  import('../games/hold-bid/HoldBidGame.tsx').then((module) => ({ default: module.HoldBidGame })),
);

// Point Gomoku's screen too.
const GomokuGame = lazy(() =>
  import('../games/link-auction/GomokuGame.tsx').then((module) => ({
    default: module.GomokuGame,
  })),
);

// Gem Black Market's screen too.
const GemGame = lazy(() =>
  import('../games/gem-exchange/GemGame.tsx').then((module) => ({ default: module.GemGame })),
);

// Auction Bingo's screen too.
const AuctionGame = lazy(() =>
  import('../games/auction-mosaic/AuctionGame.tsx').then((module) => ({
    default: module.AuctionGame,
  })),
);

// Symmetry Puzzle's screen too.
const SymmetricGame = lazy(() =>
  import('../games/symmetric/SymmetricGame.tsx').then((module) => ({
    default: module.SymmetricGame,
  })),
);

// Spot the Difference's screen too.
const SpotGame = lazy(() =>
  import('../games/spot-diff/SpotGame.tsx').then((module) => ({ default: module.SpotGame })),
);

// Heavy 13's screen too.
const ShelfGame = lazy(() =>
  import('../games/shelf/ShelfGame.tsx').then((module) => ({ default: module.ShelfGame })),
);

// Russian Roulette's screen too.
const CircuitGame = lazy(() =>
  import('../games/circuit/CircuitGame.tsx').then((module) => ({ default: module.CircuitGame })),
);

// Garden's screen: the stage Either Or hands over after selection five.
const GardenGame = lazy(() =>
  import('../games/garden/GardenGame.tsx').then((module) => ({
    default: module.GardenGame,
  })),
);

// Gradation's screen too.
const GradationGame = lazy(() =>
  import('../games/gradation/GradationGame.tsx').then((module) => ({
    default: module.GradationGame,
  })),
);

/** What a game's own screen hands the shell: its table, its records, and for a quiz the status panel's slots. */
type ScreenParts = Partial<ObservationParts> & { table?: ReactNode; info?: ReactNode };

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

  // Wall Go's moves name themselves by `action`; the message wants a `type` too, which the engine ignores.
  const onWallPlay = useCallback(
    (turn: string, action: WallAction) =>
      session.send({
        type: 'game.act',
        gameIndex,
        turn,
        action: { type: action.action, ...action },
        ...(matchId ? { matchId } : {}),
      }),
    [session, gameIndex, matchId],
  );

  // Point Gomoku's moves name themselves by `action` as well.
  const onGomokuPlay = useCallback(
    (turn: string, action: GomokuAction) =>
      session.send({
        type: 'game.act',
        gameIndex,
        turn,
        action: { type: action.action, ...action },
        ...(matchId ? { matchId } : {}),
      }),
    [session, gameIndex, matchId],
  );

  // Gem Black Market sends its moves as the match does: a `type` the engine reads.
  const onGemPlay = useCallback(
    (turn: string, action: GemAction) =>
      session.send({
        type: 'game.act',
        gameIndex,
        turn,
        action,
        ...(matchId ? { matchId } : {}),
      }),
    [session, gameIndex, matchId],
  );

  // Auction Bingo sends its moves as the match does: a `type` the engine reads.
  const onAuctionPlay = useCallback(
    (turn: string, action: AuctionAction) =>
      session.send({
        type: 'game.act',
        gameIndex,
        turn,
        action,
        ...(matchId ? { matchId } : {}),
      }),
    [session, gameIndex, matchId],
  );

  // Heavy 13 sends its moves as the match does: an `action` the engine reads, plus the `type` the message wants.
  const onShelfPlay = useCallback(
    (turn: string, action: HeavyAction) =>
      session.send({
        type: 'game.act',
        gameIndex,
        turn,
        action: { type: action.action, ...action },
        ...(matchId ? { matchId } : {}),
      }),
    [session, gameIndex, matchId],
  );

  // Russian Roulette's moves name a tool; the message wants a `type` too, which the engine ignores.
  const onCircuitPlay = useCallback(
    (turn: string, action: CircuitAction) =>
      session.send({
        type: 'game.act',
        gameIndex,
        turn,
        action: { type: 'turn', ...action },
        ...(matchId ? { matchId } : {}),
      }),
    [session, gameIndex, matchId],
  );

  // Symmetry Puzzle sends its moves as the match does: a `type` the engine reads.
  const onSymmetricPlay = useCallback(
    (turn: string, action: SymmetricAction) =>
      session.send({
        type: 'game.act',
        gameIndex,
        turn,
        action,
        ...(matchId ? { matchId } : {}),
      }),
    [session, gameIndex, matchId],
  );

  // Spot the Difference sends its moves as the match does: a `type` the engine reads.
  const onSpotPlay = useCallback(
    (turn: string, action: SpotAction) =>
      session.send({
        type: 'game.act',
        gameIndex,
        turn,
        action,
        ...(matchId ? { matchId } : {}),
      }),
    [session, gameIndex, matchId],
  );

  // Gradation sends its moves as the match does: a `type` the engine reads.
  const onGradationPlay = useCallback(
    (turn: string, action: GradationAction) =>
      session.send({
        type: 'game.act',
        gameIndex,
        turn,
        action,
        ...(matchId ? { matchId } : {}),
      }),
    [session, gameIndex, matchId],
  );

  // Garden's moves ride inside Either Or's: the room turn keys the match, the park turn keys the move.
  const garden = gardenOf(view);
  const onGardenPlay = useCallback(
    (gardenTurn: number, move: GardenMove) =>
      session.send({
        type: 'game.act',
        gameIndex,
        turn: garden?.turn ?? '',
        action: { type: 'garden', gardenTurn, move },
        ...(matchId ? { matchId } : {}),
      }),
    [session, gameIndex, matchId, garden?.turn],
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
  const observation =
    screen?.kind === 'custom' && (screen.id === 'cube-count' || screen.id === 'flag-memory');
  const wall = screen?.kind === 'custom' && screen.id === 'boundary' ? wallOf(view) : undefined;
  const gomoku =
    screen?.kind === 'custom' && screen.id === 'link-auction' ? gomokuOf(view) : undefined;
  const gem = screen?.kind === 'custom' && screen.id === 'gem-exchange' ? gemOf(view) : undefined;
  const auction =
    screen?.kind === 'custom' && screen.id === 'auction-mosaic' ? auctionOf(view) : undefined;
  const shelf = screen?.kind === 'custom' && screen.id === 'shelf' ? heavyOf(view) : undefined;
  const circuit =
    screen?.kind === 'custom' && screen.id === 'circuit' ? circuitOf(view) : undefined;
  const symmetric =
    screen?.kind === 'custom' && screen.id === 'symmetric' ? symmetricOf(view) : undefined;
  const spot = screen?.kind === 'custom' && screen.id === 'spot-diff' ? spotOf(view) : undefined;
  const gradation =
    screen?.kind === 'custom' && screen.id === 'gradation' ? gradationOf(view) : undefined;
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
        createCube={createCubeBoard}
      />
    ) : status.finished ||
      observation ||
      wall ||
      holdBid ||
      gomoku ||
      gem ||
      auction ||
      shelf ||
      circuit ||
      symmetric ||
      spot ||
      gradation ||
      garden ? undefined : (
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
  const shell = (parts?: ScreenParts): ReactNode => (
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
  return (
    <PlayWarnings.Provider value={warnings}>
      {observation && !status.finished ? (
        <Suspense fallback={shell()}>
          <ObservationGame view={view} send={session.send}>
            {shell}
          </ObservationGame>
        </Suspense>
      ) : wall ? (
        <Suspense fallback={shell()}>
          <WallGame
            wall={wall}
            selfId={seatOf(view, wall)}
            aiLabels={aiLabelsOf(view, wall, aiLabel)}
            onPlay={onWallPlay}
          >
            {shell}
          </WallGame>
        </Suspense>
      ) : holdBid ? (
        <Suspense fallback={shell()}>
          <HoldBidGame
            key={`${view.code}/${String(matchId)}/${String(gameIndex)}`}
            game={holdBid}
            serverTime={view.serverTime}
            onPlay={onPlay}
            send={session.send}
          >
            {shell}
          </HoldBidGame>
        </Suspense>
      ) : gomoku ? (
        <Suspense fallback={shell()}>
          <GomokuGame gomoku={gomoku} selfId={gomokuSeatOf(view, gomoku)} onPlay={onGomokuPlay}>
            {shell}
          </GomokuGame>
        </Suspense>
      ) : gem ? (
        <Suspense fallback={shell()}>
          <GemGame gem={gem} selfId={gemSeatOf(view, gem)} onPlay={onGemPlay}>
            {shell}
          </GemGame>
        </Suspense>
      ) : auction ? (
        <Suspense fallback={shell()}>
          <AuctionGame
            auction={auction}
            selfId={auctionSeatOf(view, auction)}
            onPlay={onAuctionPlay}
          >
            {shell}
          </AuctionGame>
        </Suspense>
      ) : shelf ? (
        <Suspense fallback={shell()}>
          <ShelfGame heavy={shelf} selfId={heavySeatOf(view, shelf)} onPlay={onShelfPlay}>
            {shell}
          </ShelfGame>
        </Suspense>
      ) : circuit ? (
        <Suspense fallback={shell()}>
          <CircuitGame
            circuit={circuit}
            selfId={circuitSeatOf(view, circuit)}
            onPlay={onCircuitPlay}
          >
            {shell}
          </CircuitGame>
        </Suspense>
      ) : symmetric ? (
        <Suspense fallback={shell()}>
          <SymmetricGame symmetric={symmetric} onPlay={onSymmetricPlay}>
            {shell}
          </SymmetricGame>
        </Suspense>
      ) : spot ? (
        <Suspense fallback={shell()}>
          <SpotGame spot={spot} onPlay={onSpotPlay}>
            {shell}
          </SpotGame>
        </Suspense>
      ) : gradation ? (
        <Suspense fallback={shell()}>
          <GradationGame
            game={gradation}
            selfId={gradationSeatOf(view, gradation)}
            onPlay={onGradationPlay}
          >
            {shell}
          </GradationGame>
        </Suspense>
      ) : garden ? (
        <Suspense fallback={shell()}>
          <GardenGame garden={garden.park} selfId={garden.selfId} onPlay={onGardenPlay}>
            {shell}
          </GardenGame>
        </Suspense>
      ) : (
        shell()
      )}
    </PlayWarnings.Provider>
  );
}
