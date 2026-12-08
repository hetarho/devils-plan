import type { RoomView } from '@archive/contracts';
import { useMemo } from 'react';
import type { Session } from '../net/session.ts';
import { RoomScreen } from '../screens/RoomScreen.tsx';
import { TopBar } from '../screens/TopBar.tsx';
import { createAppStore } from '../store.ts';
import { sampleView } from '../play/sample.ts';
import type { TourGame } from './tournament-model.ts';

// The result sheet and the tournament board on sample views (`?results-sample=practice|casual|tournament|
// interlude|token`, development only), to be set beside the legacy screens at each size. Messages the
// screens send land in `window.sent`.

const tournament = (patch: Partial<TourGame> = {}): TourGame => ({
  size: 5,
  day: 2,
  phase: 'before-main',
  lastDay: false,
  alive: ['p1', 'p2', 'p3'],
  living: ['p1', 'p2'],
  prison: ['p3'],
  exile: ['p4'],
  finalists: [],
  exileOpen: true,
  trialPassed: false,
  out: [{ id: 'p5', day: 1, stage: 'prison' }],
  token: null,
  stage: { kind: 'main', gameId: 'market', participants: ['p1', 'p2', 'p3'], losers: 1 },
  log: [
    {
      day: 1,
      kind: 'main',
      gameId: 'branch-choice',
      ranking: ['p2', 'p1', 'p3', 'p4', 'p5'],
      living: ['p2', 'p1'],
      prison: ['p3'],
      exiled: ['p4'],
    },
    { day: 1, kind: 'prison', gameId: 'shelf', ranking: ['p3', 'p5'], eliminated: ['p5'] },
  ],
  finalWins: {},
  champion: null,
  standings: [],
  canTryTrial: true,
  lastResult: {
    day: 1,
    kind: 'prison',
    gameId: 'shelf',
    ranking: ['p3', 'p5'],
    prison: ['p3'],
    eliminated: ['p5'],
    notes: { p3: '12점' },
  },
  ...patch,
});

export function resultsSampleView(kind: string): RoomView {
  const base = sampleView();
  const scores = [9, 12, 5, 5, 2];
  const players = base.players.map((player, index) => ({
    ...player,
    totalScore: scores[index] ?? 0,
    gameScores: [scores[index] ?? 0, 3],
    bot: index === 4,
  }));
  const finished: RoomView = {
    ...base,
    stage: 'finished',
    players,
    settings: { ...base.settings, games: ['draw-limit', 'market'] },
  };
  if (kind === 'practice') {
    return {
      ...finished,
      mode: 'practice',
      openLobby: false,
      settings: { ...finished.settings, games: ['draw-limit'] },
    };
  }
  if (kind === 'tournament') {
    return {
      ...finished,
      mode: 'tournament',
      openLobby: false,
      tournament: tournament() as RoomView['tournament'],
    };
  }
  if (kind === 'interlude' || kind === 'token') {
    const game =
      kind === 'token'
        ? tournament({
            phase: 'token',
            stage: null,
            token: { holder: 'p1', candidates: ['p2', 'p3'], required: false },
            tokenDueAt: base.serverTime + 20_000,
          })
        : tournament();
    return {
      ...base,
      stage: 'interlude',
      mode: 'tournament',
      openLobby: false,
      players,
      tournament: game as RoomView['tournament'],
    };
  }
  return finished;
}

export function ResultsSample({ kind }: { kind: string }) {
  const { store, session } = useMemo(() => {
    const created = createAppStore({
      deviceId: 'sample',
      name: '나',
      resuming: false,
      reload: () => false,
    });
    created.getState().receiveView(resultsSampleView(kind));
    const log = window as unknown as { sent?: unknown[] };
    log.sent = [];
    const fake = {
      send: (message: unknown) => {
        log.sent?.push(message);
        return true;
      },
      leave: () => true,
    } as unknown as Session;
    return { store: created, session: fake };
  }, [kind]);
  return (
    <>
      <TopBar name="나" onPlayerMenu={null} />
      <main className="shell" data-screen="room">
        <RoomScreen store={store} session={session} />
      </main>
    </>
  );
}
